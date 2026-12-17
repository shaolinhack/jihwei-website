/**
 * render.mjs — 把 content/ 的 JSON 內容渲染成語意化的 HTML。
 * 零相依，所以 Docker 建置階段不需要 npm install。
 */

import { readFileSync } from 'node:fs';

import { icon, brandIcon } from './icons.mjs';

/* ── 世界地圖底圖 ──────────────────────────────────────────
   src/world-map.svg 由 Natural Earth 的國界資料轉成等距長方投影，
   整張圖是 lng -180~180、lat 90~-90 的線性對應（viewBox 2000x1000）。
   上下各裁掉幾乎無人造訪的極區，版面才不會留一大片空白。
   ──────────────────────────────────────────────────────── */

const MAP_LAT_TOP = 84;      // 裁切後的最北緯度
const MAP_LAT_BOTTOM = -57;  // 裁切後的最南緯度
const MAP_CROP_TOP = ((90 - MAP_LAT_TOP) / 180) * 100;
const MAP_CROP_SPAN = ((MAP_LAT_TOP - MAP_LAT_BOTTOM) / 180) * 100;

let worldMapCache = null;

function readWorldMap() {
  if (worldMapCache !== null) return worldMapCache;
  try {
    worldMapCache = readFileSync(new URL('./world-map.svg', import.meta.url), 'utf8');
  } catch {
    worldMapCache = '';
  }
  return worldMapCache;
}

/**
 * 回傳裁切好的底圖，並把去過的國家標記起來（data-visited），
 * 讓整塊國土連同圖釘一起上色 —— 小國家光看圖釘不容易注意到。
 */
function worldMapSvg(visitedIso) {
  const svg = readWorldMap();
  if (!svg) return '';

  const y = ((90 - MAP_LAT_TOP) / 180) * 1000;
  const h = ((MAP_LAT_TOP - MAP_LAT_BOTTOM) / 180) * 1000;
  let out = svg.replace('viewBox="0 0 2000 1000"', `viewBox="0 ${y.toFixed(1)} 2000 ${h.toFixed(1)}"`);

  const wanted = new Set(toArray(visitedIso).map(String));
  if (wanted.size) {
    out = out.replace(/<path data-iso="(\d+)"/g, (match, iso) =>
      wanted.has(iso) ? `<path data-visited="true" data-iso="${iso}"` : match
    );
  }
  return out;
}

/* ── 工具 ─────────────────────────────────────────────────── */

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 極簡行內 Markdown：**粗體**、*斜體*、[文字](網址)、`程式碼`。
 * 一律先做 HTML 轉義，所以內容不可能注入標籤。
 */
export function inline(text) {
  // 保留原文的硬斷行 —— 原站有些段落是刻意斷在特定位置的
  return escapeHtml(text)
    .replace(/\n/g, '<br>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, href) => {
      const external = /^https?:\/\//.test(href);
      const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : '';
      return `<a href="${escapeHtml(href)}"${attrs}>${label}</a>`;
    });
}

const paragraphs = (body) =>
  toArray(body).map((line) => `<p>${inline(line)}</p>`).join('\n');

const toArray = (value) => (Array.isArray(value) ? value : value == null ? [] : [value]);

function image(img, extra = '') {
  if (!img?.src) return '';
  const dims = [
    img.width ? ` width="${escapeHtml(img.width)}"` : '',
    img.height ? ` height="${escapeHtml(img.height)}"` : '',
  ].join('');
  return `<img src="${escapeHtml(img.src)}" alt="${escapeHtml(img.alt ?? '')}"${dims} loading="${
    img.eager ? 'eager' : 'lazy'
  }" decoding="async"${extra}>`;
}

/**
 * 區塊外層的 class。沒有指定底色的標成 section--plain：
 * 兩個相鄰的同色區塊會各出一份上下內距，中間就空得太誇張，
 * CSS 靠這個標記把後面那塊的上內距收掉。
 */
function sectionClass(b, extra = '') {
  return ['section', extra, b?.background ? `section--${b.background}` : 'section--plain']
    .filter(Boolean)
    .join(' ');
}

function actions(list) {
  const items = toArray(list).filter((a) => a?.href && a?.label);
  if (!items.length) return '';
  const buttons = items
    .map((a) => {
      const variant = a.variant === 'secondary' ? 'secondary' : 'primary';
      const external = /^https?:\/\//.test(a.href);
      const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : '';
      return `<a class="btn btn--${variant}" href="${escapeHtml(a.href)}"${attrs}>${escapeHtml(a.label)}</a>`;
    })
    .join('\n      ');
  return `<div class="actions">\n      ${buttons}\n    </div>`;
}

/**
 * 中文斷行：瀏覽器可以在任兩個漢字之間斷，所以長標題常常斷在詞中間
 * （《麵包小偷》被切成「麵包小」「偷》」）。字典斷詞對專有名詞不準，
 * 所以這裡用兩條確定性規則，在建置時就把不該斷的地方綁死：
 *
 *   1. 括號內整塊不斷 —— 《》「」【】〈〉
 *   2. 名單上的專有名詞整塊不斷 —— 社群與活動名稱，瀏覽器沒有字典認得出來
 *
 * 標點本身不孤立（行首不出現 》」）交給 CSS 的 line-break: strict。
 */
const NO_BREAK_TERMS = [
  '好南人Fun學趣', '好南人fun學趣', '好南人 Fun 學趣',
  'HPX高雄讀書會', 'HPX 高雄讀書會', 'HPXKH', 'HP10KH', 'HP9KH', 'HP8KH', 'HP7KH', 'HP6KH', 'HP2TN',
  'VIBE CODING', '烤箱讀書會', '職人分享會', '新人小聚', '輕鬆聚', '主題式閱讀',
  '實踐分享會', '聯合大聚', '年度大聚', '書出桌遊', '短影音實踐團',
];

function nowrapSpans(html) {
  if (!html) return html;
  // 只處理標籤與 HTML 實體以外的文字，免得把 <a href> 或 &quot; 切壞
  return html
    .split(/(<[^>]*>|&[a-zA-Z#0-9]+;)/)
    .map((part, i) => {
      if (i % 2 === 1) return part; // 標籤或實體，原樣放回
      let out = part;
      // 括號整塊
      out = out.replace(/([《「【〈][^》」】〉]{1,24}[》」】〉])/g, '<span class="nb">$1</span>');
      // 專有名詞（長的先換，避免短的先吃掉）
      for (const term of [...NO_BREAK_TERMS].sort((a, b) => b.length - a.length)) {
        if (!out.includes(term)) continue;
        out = out.split(term).join(`<span class="nb">${term}</span>`);
      }
      return out;
    })
    .join('');
}

const heading = (text, level = 2) =>
  text ? `<h${level}>${nowrapSpans(inline(text))}</h${level}>` : '';

const eyebrow = (text) => (text ? `<p class="eyebrow">${escapeHtml(text)}</p>` : '');

/**
 * 社群連結列。圖示只是視覺，真正的名稱放在 aria-label 與 title，
 * 螢幕閱讀器與滑鼠停留都拿得到。
 */
function renderSocialRow(items, className = 'social-row') {
  const links = toArray(items)
    .filter((item) => item.href && item.icon)
    .map(
      (item) =>
        `<li><a href="${escapeHtml(item.href)}" target="_blank" rel="noopener noreferrer" ` +
        `aria-label="${escapeHtml(item.label)}" title="${escapeHtml(item.label)}">` +
        `${brandIcon(item.icon, { size: 20 })}</a></li>`
    )
    .join('\n        ');
  return links ? `<ul class="${className}">\n        ${links}\n      </ul>` : '';
}

/* ── 區塊 ─────────────────────────────────────────────────── */

const blocks = {
  /** 首屏主視覺 */
  hero(b) {
    const copy = `
      ${eyebrow(b.eyebrow)}
      ${heading(b.title, 1)}
      ${b.subtitle ? `<p class="lead">${inline(b.subtitle)}</p>` : ''}
      ${actions(b.actions)}`;

    if (!b.image?.src) {
      return `<section class="hero">
  <div class="container">
    <div class="prose${b.align === 'center' ? ' prose--center' : ''}">${copy}
    </div>
  </div>
</section>`;
    }

    return `<section class="hero hero--with-image">
  <div class="container">
    <div class="hero__grid">
      <div class="prose">${copy}
      </div>
      <div class="hero__media">${image({ ...b.image, eager: true })}</div>
    </div>
  </div>
</section>`;
  },

  /** 首屏封面：背景照 + Logo + 頭像 */
  cover(b) {
    // 疊圖層要單獨包一層 stage：直接貼齊 .cover 的話，會連姓名那一段的高度
    // 一起算進去，頭像的位置就會往下跑而壓到姓名。
    return `<section class="cover">
  <div class="cover__stage">
    ${b.background?.src ? `<div class="cover__bg">${image({ ...b.background, eager: true })}</div>` : ''}
    <div class="container cover__inner">
      ${b.logo?.src ? `<div class="cover__logo">${image({ ...b.logo, eager: true })}</div>` : ''}
      ${b.tagline ? `<p class="cover__tagline">${escapeHtml(b.tagline)}</p>` : ''}
    </div>
    ${b.avatar?.src ? `<div class="cover__avatar">${image({ ...b.avatar, eager: true })}</div>` : ''}
  </div>
  ${b.name ? `<h1 class="cover__name">${inline(b.name)}</h1>` : ''}
</section>`;
  },

  /** 自介：左側敘述，右側身份與社群 */
  profile(b) {
    const highlights = toArray(b.highlights)
      .map((x) => `<li>${inline(x)}</li>`)
      .join('\n        ');
    const roles = toArray(b.roles)
      .map((x) => `<li>${inline(x)}</li>`)
      .join('\n        ');

    return `<section class="section">
  <div class="container">
    <div class="prose"><h2>${escapeHtml(b.title ?? 'ABOUT ME')}</h2></div>
    <div class="profile">
      <div class="profile__bio reveal">
        ${paragraphs(b.body)}
      </div>
      <div class="profile__side reveal">
        ${renderSocialRow(b.social)}
        ${highlights ? `<ul class="profile__highlights">\n        ${highlights}\n      </ul>` : ''}
        ${roles ? `<ul class="profile__roles">\n        ${roles}\n      </ul>` : ''}
        ${b.note ? `<p class="profile__note">${inline(b.note)}</p>` : ''}
        ${
          b.noteAction
            ? `<a class="mail-link" href="${escapeHtml(b.noteAction.href)}">` +
              `${icon(b.noteAction.icon ?? 'mail', { size: 18 })}` +
              `<span>${escapeHtml(b.noteAction.label)}</span></a>`
            : ''
        }
      </div>
    </div>
  </div>
</section>`;
  },

  /**
   * 書單。每本書列出在哪裡被提到過，把 Podcast、書聚、文章串成一張網——
   * 這是散在各處的內容做不到的事，也是站內連結最密的一頁。
   */
  books(b) {
    const items = toArray(b.items)
      .map((book) => {
        // 書封有版權，不能抓也不能自己存。改用書名首字做成識別標記：
        // 完全是自己產生的圖形，配色由書名決定所以每本固定不變。
        const tone = [...book.title].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7) % 6;
        const glyph = book.glyph ?? [...book.title.replace(/^[《「（(]/, '')][0] ?? '書';
        const sources = toArray(book.sources)
          .map(
            (s) =>
              `<li><a href="${escapeHtml(s.href)}">` +
              `<span class="book__kind">${escapeHtml(s.kind)}</span>` +
              `${escapeHtml(s.label)}</a></li>`
          )
          .join('\n          ');
        return `<li class="book reveal">
        <div class="book__mark" data-tone="${tone}" aria-hidden="true">${escapeHtml(glyph)}</div>
        <h3 class="book__title">${escapeHtml(book.title)}</h3>
        ${book.meta ? `<p class="book__meta">${escapeHtml(book.meta)}</p>` : ''}
        ${book.note ? `<p class="book__note">${inline(book.note)}</p>` : ''}
        <ul class="book__sources">
          ${sources}
        </ul>
      </li>`;
      })
      .join('\n      ');

    return `<section class="${sectionClass(b)}">
  <div class="container">
    <div class="prose">
      ${eyebrow(b.eyebrow)}
      ${heading(b.title)}
      ${b.body ? paragraphs(b.body) : ''}
    </div>
    <ul class="books">
      ${items}
    </ul>
  </div>
</section>`;
  },

  /** 品牌標誌列 */
  logos(b) {
    const items = toArray(b.items)
      .map(
        (item) => `<li class="logos__item${item.label ? ' logos__item--named' : ''} reveal">
        ${image(item)}
        ${item.label ? `<span class="logos__label">${inline(item.label)}</span>` : ''}
      </li>`
      )
      .join('\n      ');

    return `<section class="${sectionClass(b)}">
  <div class="container">
    <div class="prose"><h2>${escapeHtml(b.title ?? 'BRAND')}</h2></div>
    <ul class="logos">
      ${items}
    </ul>
  </div>
</section>`;
  },

  /** 經歷 */
  experience(b) {
    const items = toArray(b.items)
      .map((item) => {
        const org = item.href
          ? `<a href="${escapeHtml(item.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.org)}</a>`
          : escapeHtml(item.org ?? '');
        return `<li class="experience__item reveal">
        <h3 class="experience__role">${inline(item.role)}</h3>
        ${org ? `<p class="experience__org">${org}</p>` : ''}
        <p class="experience__period">${escapeHtml(item.period ?? '')}</p>
      </li>`;
      })
      .join('\n      ');

    return `<section class="${sectionClass(b)}">
  <div class="container">
    <div class="prose"><h2>${escapeHtml(b.title ?? 'EXPERIENCE')}</h2></div>
    <ul class="experience">
      ${items}
    </ul>
  </div>
</section>`;
  },

  /** 文章頁抬頭：標題、日期、閱讀時間、封面 */
  /**
   * 社團原文照搬。text 一字不改、連換行都保留，所以這裡不跑 markdown，
   * 只做 HTML 轉義，再用 white-space: pre-wrap 還原排版。
   */
  'post-original'(b) {
    const meta = [b.author, b.date].filter(Boolean).map(escapeHtml).join(' · ');
    // href 只留作出處紀錄，預設不渲染成連結：內文已經整段存在本站，
    // 不要讓這一頁的可讀性綁在臉書還活著這件事上。
    // 真的想放連結時才在內容檔寫 showSource: true。
    const src = b.showSource === true && b.href && /^https?:\/\//.test(b.href)
      ? `<a class="fbpost__src" href="${escapeHtml(b.href)}" target="_blank" rel="noopener noreferrer">看社團原文 →</a>`
      : '';
    return `<section class="${sectionClass(b)}">
  <div class="container">
    ${b.title ? `<div class="prose">${eyebrow(b.eyebrow)}${heading(b.title, b.level ?? 2)}${paragraphs(b.body)}</div>` : ''}
    <article class="fbpost">
      <header class="fbpost__head">
        ${b.source ? `<p class="fbpost__group">${escapeHtml(b.source)}</p>` : ''}
        ${meta ? `<p class="fbpost__meta">${meta}</p>` : ''}
      </header>
      ${image(b.image, ' class="fbpost__img"')}
      <div class="fbpost__text">${escapeHtml(b.text ?? '')}</div>
      ${src}
    </article>
  </div>
</section>`;
  },

  'post-header'(b) {
    const date = b.published ? new Date(b.published) : null;
    const iso = date ? date.toISOString().slice(0, 10) : '';
    const shown = date
      ? `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`
      : '';

    const meta = [
      shown ? `<time datetime="${iso}">${shown}</time>` : '',
      b.readTime ? `<span>${escapeHtml(b.readTime)}</span>` : '',
    ]
      .filter(Boolean)
      .join('<span aria-hidden="true">·</span>');

    return `<article class="post">
  <header class="post__header">
    <div class="container">
      <div class="post__head-inner">
      <a class="post__back" href="${escapeHtml(b.backHref ?? '/blog')}">← ${escapeHtml(b.backLabel ?? '回部落格')}</a>
      <h1>${inline(b.title)}</h1>
      ${meta ? `<p class="post__meta">${meta}</p>` : ''}
      </div>
    </div>
  </header>
  ${
    b.cover?.src
      ? `<div class="container"><div class="post__cover${
          b.coverSize === 'small' ? ' post__cover--small' : ''
        }">${image({ ...b.cover, eager: true })}</div></div>`
      : ''
  }`;
  },

  /** 文章內文：把節點陣列渲染成語意化 HTML */
  article(b) {
    const nodes = toArray(b.nodes)
      .map((node) => {
        switch (node.t) {
          case 'h2':
          case 'h3':
            return `<${node.t}>${inline(node.text)}</${node.t}>`;
          case 'ul':
          case 'ol':
            return `<${node.t}>${toArray(node.items)
              .map((x) => `<li>${inline(x)}</li>`)
              .join('')}</${node.t}>`;
          case 'img':
            // 文章裡的圖點一下可以放大看（原站也是這個行為）
            return `<figure>${image(node, ' class="zoomable" tabindex="0" role="button"' +
              ' aria-label="放大檢視圖片"')}${
              node.caption ? `<figcaption>${inline(node.caption)}</figcaption>` : ''
            }</figure>`;
          case 'quote':
            return `<blockquote>${inline(node.text)}</blockquote>`;
          case 'hr':
            return '<hr>';
          default:
            return `<p>${inline(node.text)}</p>`;
        }
      })
      .join('\n      ');

    return `  <div class="container">
    <div class="post__body">
      ${nodes}
    </div>
  </div>
</article>`;
  },

  /** 純文字段落。level 用來指定標題階層 —— 每頁應該剛好有一個 h1。 */
  prose(b) {
    return `<section class="${sectionClass(b)}">
  <div class="container">
    <div class="prose${b.align === 'center' ? ' prose--center' : ''}">
      ${eyebrow(b.eyebrow)}
      ${heading(b.title, b.level ?? 2)}
      ${paragraphs(b.body)}
      ${actions(b.actions)}
    </div>
  </div>
</section>`;
  },

  /** 圖文並排 */
  split(b) {
    return `<section class="${sectionClass(b, 'split')}${b.mediaPosition === 'right' ? ' split--media-right' : ''}">
  <div class="container">
    <div class="split__grid">
      <div class="split__media">${image(b.image)}</div>
      <div class="prose">
        ${eyebrow(b.eyebrow)}
        ${heading(b.title)}
        ${paragraphs(b.body)}
        ${actions(b.actions)}
      </div>
    </div>
  </div>
</section>`;
  },

  /** 卡片列表（服務項目、作品集、文章…） */
  cards(b) {
    const rawItems = toArray(b.items);
    const items = toArray(b.items)
      .map((item) => {
        // until 之前算「進行中」，之後算「已結束」。這裡先在建置時算一次，
        // 頁面載入時瀏覽器再依當下時間校正一次（見 BEHAVIOUR_SCRIPT），
        // 這樣就算很久沒重新建置，訪客看到的狀態也是對的。
        const until = item.until ? Date.parse(item.until) : NaN;
        const dated = Number.isFinite(until);
        const done = dated && Date.now() > until;
        const label = done ? item.badgeDone ?? '' : item.badge ?? '';
        const cls = [
          'card',
          label || item.highlight ? (done ? 'card--done' : 'card--highlight') : '',
        ].filter(Boolean).join(' ');
        const badgeAttrs = [
          item.badge ? ` data-live="${escapeHtml(item.badge)}"` : '',
          item.badgeDone ? ` data-done="${escapeHtml(item.badgeDone)}"` : '',
        ].join('');
        // 宣傳圖有橫式也有直式，固定比例再裁切會切掉重要資訊。
        // 這裡改成：整張圖完整放進固定比例的框（contain），框內空白處
        // 用同一張圖放大模糊當底色填滿，卡片高度一致又不會裁到東西。
        const media = item.image?.src
          ? `<div class="card__media">
        ${image({ ...item.image, alt: '' }, ' class="card__media-bg" aria-hidden="true"')}
        ${image(item.image, ' class="card__media-img"')}
      </div>`
          : '';
        const inner = `
      ${media}
      ${label ? `<p class="card__badge"${badgeAttrs}>${escapeHtml(label)}</p>` : ''}
      ${item.meta ? `<p class="card__meta">${escapeHtml(item.meta)}</p>` : ''}
      ${heading(item.title, 3)}
      ${item.body ? `<p>${inline(item.body)}</p>` : ''}`;
        const dataUntil = dated ? ` data-until="${escapeHtml(item.until)}"` : '';
        // 篩選用：年份優先用 item.year（民國），沒有才從 meta 裡找。
        // meta 現在顯示西元，不能再靠它推民國年。
        const yr = item.year ? [null, String(item.year)] : /(\d{3})\./.exec(item.meta ?? '');
        const itemTags = (Array.isArray(item.tags) ? item.tags : item.tags ? [item.tags] : [])
          .map(String)
          .filter(Boolean);
        const dataFilter =
          (yr ? ` data-year="${yr[1]}"` : '') +
          (itemTags.length ? ` data-tags="${escapeHtml(itemTags.join(' '))}"` : '');
        return item.href
          ? `<a class="${cls}" href="${escapeHtml(item.href)}"${dataUntil}${dataFilter}>${inner}
    </a>`
          : `<article class="${cls}"${dataUntil}${dataFilter}>${inner}
    </article>`;
      })
      .join('\n    ');

    // headerAction 是標題同一列右邊的小連結。標題與連結要對齊，
    // 所以包一層 section-head，不能只是把連結塞進 prose 裡。
    const head = b.headerAction?.href
      ? `<div class="section-head">
        ${heading(b.title)}
        <a class="section-head__link" href="${escapeHtml(b.headerAction.href)}">${escapeHtml(
          b.headerAction.label ?? ''
        )}</a>
      </div>`
      : heading(b.title);
    const intro = [eyebrow(b.eyebrow), head, b.body ? paragraphs(b.body) : '']
      .filter(Boolean)
      .join('\n      ');

    const cardFilter = filterBar(b, rawItems, {
      yearOf: (i) => /(\d{3})\./.exec(i.meta ?? '')?.[1],
    });

    return `<section class="${sectionClass(b)}">
  <div class="container">${
      intro
        ? `
    <div class="prose${b.align === 'center' ? ' prose--center' : ''}">
      ${intro}
    </div>`
        : ''
    }
    ${cardFilter}
    <div class="cards${b.ratio === 'square' ? ' cards--square' : ''}${
      // 白名單：class 名稱來自內容檔，不能讓它直接寫進 HTML
      ['quotes', 'swipe'].includes(b.style) ? ` cards--${b.style}` : ''
    }">
    ${items}
    </div>${actions(b.actions) ? `
    ${actions(b.actions)}` : ''}
  </div>
</section>`;
  },

  /** 圖庫 */
  gallery(b) {
    const figures = toArray(b.images)
      .map(
        (img) => `<figure>
      ${image(img)}
      ${img.caption ? `<figcaption>${inline(img.caption)}</figcaption>` : ''}
    </figure>`
      )
      .join('\n    ');

    return `<section class="${sectionClass(b)}">
  <div class="container">
    <div class="prose">
      ${eyebrow(b.eyebrow)}
      ${heading(b.title)}
    </div>
    <div class="gallery">
    ${figures}
    </div>
  </div>
</section>`;
  },

  /** 行動呼籲 */
  cta(b) {
    return `<section class="section section--tight section--subtle">
  <div class="container">
    <div class="prose prose--center">
      ${heading(b.title)}
      ${b.body ? paragraphs(b.body) : ''}
      ${actions(b.actions)}
    </div>
  </div>
</section>`;
  },

  /**
   * 旅遊足跡地圖。底圖是等距長方投影（src/world-map.svg），這個投影的好處是
   * 經緯度換成畫面座標只是一次線性換算，所以圖釘位置在建置時就能算好寫死，
   * 前端不需要任何地圖函式庫，離線也能正確顯示。
   *
   *   x = (lng + 180) / 360
   *   y = (90 - lat) / 180
   *
   * 南極與北極圈幾乎沒有人去，整張 2:1 的圖放上頁面會有一大片空白，
   * 所以上下各裁掉一段（MAP_LAT_TOP / MAP_LAT_BOTTOM），圖釘換算也跟著裁。
   */
  'travel-map'(b) {
    const countries = toArray(b.items);

    /** 一筆造訪紀錄攤平成 { start, end, cities, country }，用來算統計與排時間序 */
    const visits = countries.flatMap((c) =>
      toArray(c.visits).map((v) => ({ ...v, country: c }))
    );
    const visited = countries.filter((c) => toArray(c.visits).length);
    const wishlist = countries.filter((c) => !toArray(c.visits).length);

    const isoList = visited.map((c) => String(c.iso)).filter(Boolean);

    /** 由 ISO 3166-1 兩碼產生國旗符號 —— 不必為每個國家準備圖檔 */
    const flag = (code) =>
      typeof code === 'string' && /^[A-Za-z]{2}$/.test(code)
        ? String.fromCodePoint(...[...code.toUpperCase()].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65))
        : '';

    /**
     * 起訖日兩端都寫完整的年月日：
     *   2026.01.09 → 2026.01.15   成為   2026.01.09–2026.01.15
     *   2014.05.27 → 2014.06.24   成為   2014.05.27–2014.06.24
     *   2025.09    （沒有結束日）  成為   2025.09
     *
     * 刻意不省略重複的年月。「2026.01.09–15」雖然短，但讀的人得自己回頭
     * 補上年月才知道是哪一天，跨月時更容易誤讀。
     */
    const dateRange = (v) => {
      const start = String(v.start ?? '').trim();
      const end = String(v.end ?? '').trim();
      if (!start) return '';
      if (!end || end === start) return start;
      return `${start}–${end}`;
    };

    /** 一個國家的所有行程，由舊到新 */
    const trips = (c) =>
      toArray(c.visits)
        .filter((v) => v.start)
        .sort((x, y) => String(x.start).localeCompare(String(y.start)));

    const lastStart = (c) => String(trips(c).at(-1)?.start ?? '');

    /**
     * 一個國家走過的所有城市，去重後依首次造訪的順序排列。
     * 同一座城市去過好幾趟只列一次 —— 重複的地名在清單上沒有新資訊，
     * 「哪一趟去的」則由上方各自獨立的日期承擔。
     */
    const spotsOf = (c) => {
      const seen = new Set();
      for (const name of [...toArray(c.spots), ...trips(c).flatMap((v) => toArray(v.spots))]) {
        if (name) seen.add(String(name));
      }
      return [...seen];
    };

    const placesOf = (c) => {
      const seen = new Map();
      for (const v of trips(c)) {
        for (const city of toArray(v.cities)) {
          if (!seen.has(city.name)) seen.set(city.name, city);
        }
      }
      return [...seen.values()];
    };

    const latest = visits
      .map((v) => v.start)
      .filter(Boolean)
      .sort()
      .pop();

    const cityCount = new Set(
      visits.flatMap((v) => toArray(v.cities).map((city) => city.name))
    ).size;

    /** 經緯度 → 地圖上的百分比座標。超出裁切範圍回傳 null */
    const project = (lat, lng) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      const x = ((lng + 180) / 360) * 100;
      const y = ((((90 - lat) / 180) * 100) - MAP_CROP_TOP) / MAP_CROP_SPAN * 100;
      return y < 0 || y > 100 ? null : { x, y };
    };

    /**
     * 地圖上的城市點。每個國家取「去過的城市」與「該國主要城市」的聯集：
     * 去過的上色，沒去過的是灰的 —— 放大之後一眼看得出還有哪裡沒走過。
     *
     * 世界視角只顯示去過的小點；放大到某個國家後，該國的點才會變大並標出名稱。
     */
    const cityDots = countries
      .flatMap((c) => {
        const visitedNames = new Set(placesOf(c).map((city) => city.name));
        const all = [
          ...placesOf(c),
          ...toArray(c.majors).filter((m) => !visitedNames.has(m.name)),
        ];

        return all.map((city) => {
          const pos = project(city.lat, city.lng);
          if (!pos) return '';
          const been = visitedNames.has(city.name);
          return `<span class="travel-city${been ? ' travel-city--been' : ''}"
          data-country="${escapeHtml(c.code)}"
          style="--x:${pos.x.toFixed(3)}%;--y:${pos.y.toFixed(3)}%">
          <span class="travel-city__dot" aria-hidden="true"></span>
          <span class="travel-city__name">${escapeHtml(city.name)}</span>
        </span>`;
        });
      })
      .filter(Boolean)
      .join('\n        ');

    // 國家圖釘。一個國家一支，行程與城市收在說明卡裡。
    const pins = countries
      .map((c, index) => {
        const pos = project(c.lat, c.lng);
        if (!pos) return '';

        const list = trips(c);
        const wish = !list.length;
        const summary = wish ? '想去' : list.map(dateRange).join('、');

        const places = placesOf(c).map((city) => city.name).join('、');
        const detail = list.length
          ? list
              .map((v) => `<span class="travel-pin__when">${escapeHtml(dateRange(v))}</span>`)
              .join('') +
            (places ? `<span class="travel-pin__where">${escapeHtml(places)}</span>` : '')
          : '';

        // bbox 轉成地圖上的百分比框，前端據此決定放大倍率與位移
        const box = toArray(c.bbox);
        const focus =
          box.length === 4
            ? (() => {
                const a = project(box[3], box[0]); // 左上（最大緯度、最小經度）
                const z = project(box[1], box[2]); // 右下
                return a && z
                  ? ` data-x0="${a.x.toFixed(3)}" data-y0="${a.y.toFixed(3)}"` +
                    ` data-x1="${z.x.toFixed(3)}" data-y1="${z.y.toFixed(3)}"`
                  : '';
              })()
            : '';

        return `<button type="button" class="travel-pin${wish ? ' travel-pin--wish' : ''}"
        id="pin-${index}" style="--x:${pos.x.toFixed(3)}%;--y:${pos.y.toFixed(3)}%"
        data-country="${escapeHtml(c.code)}"
        data-name="${escapeHtml(c.name)}"
        data-summary="${escapeHtml(summary)}"
        data-brief="${escapeHtml(
          list.length > 2
            ? `去過 ${list.length} 次 · 最近 ${dateRange(list.at(-1))}`
            : summary,
        )}"${focus}
        aria-expanded="false" aria-label="${escapeHtml(`${c.name}，${summary}`)}">
        <span class="travel-pin__dot" aria-hidden="true"></span>
        <span class="travel-pin__card" role="tooltip">
          <span class="travel-pin__name">${escapeHtml(`${flag(c.code)} ${c.name}`.trim())}</span>
          ${detail || `<span class="travel-pin__when">${escapeHtml(summary)}</span>`}
          ${c.note ? `<span class="travel-pin__note">${escapeHtml(c.note)}</span>` : ''}
        </span>
      </button>`;
      })
      .filter(Boolean)
      .join('\n      ');

    // 國家清單，依洲分段；段內依最近一次造訪由新到舊
    const countryRow = ((c) => {
        const when = [...trips(c)]
          .reverse()
          .map((v) => `<li class="travel-when">${escapeHtml(dateRange(v))}</li>`)
          .join('\n            ');

        const places = placesOf(c)
          .map((city) => `<li class="travel-place">${escapeHtml(city.name)}</li>`)
          .join('\n            ');

        // 景點只列文字 —— 同一座城市裡的寺廟、商場、樂園彼此相距不過幾公里，
        // 在世界地圖的尺度下畫不出差別，硬標只會疊成一點。
        const spots = spotsOf(c);

        const times = trips(c).length;

        return `<li class="travel-list__item reveal">
        <span class="travel-list__head">
          <span class="travel-list__flag" aria-hidden="true">${flag(c.code)}</span>
          <span class="travel-list__name">${escapeHtml(c.name)}${c.en ? `<span class="travel-list__en">${escapeHtml(c.en)}</span>` : ''}</span>
          ${times > 1 ? `<span class="travel-list__times">去過 ${times} 次</span>` : ''}
          ${c.note ? `<span class="travel-list__note">${escapeHtml(c.note)}</span>` : ''}
        </span>
        <div class="travel-detail">
          <ol class="travel-whens">
            ${when}
          </ol>
          <div class="travel-spots-wrap">
            <ul class="travel-places">
              ${places}
            </ul>
            ${spots.length ? `<p class="travel-spots">${escapeHtml(spots.join('、'))}</p>` : ''}
          </div>
        </div>
      </li>`;
    });

    // 洲別的排列順序：先放去過最多國家的，數量相同時依固定順序，輸出才穩定
    const CONTINENT_ORDER = ['亞洲', '歐洲', '大洋洲', '北美洲', '南美洲', '非洲', '南極洲'];

    const byContinent = new Map();
    for (const c of visited) {
      const key = c.continent || '其他';
      if (!byContinent.has(key)) byContinent.set(key, []);
      byContinent.get(key).push(c);
    }

    const groups = [...byContinent.entries()]
      .sort((a, z) => {
        if (z[1].length !== a[1].length) return z[1].length - a[1].length;
        const ia = CONTINENT_ORDER.indexOf(a[0]);
        const iz = CONTINENT_ORDER.indexOf(z[0]);
        return (ia < 0 ? 99 : ia) - (iz < 0 ? 99 : iz);
      })
      .map(([name, list]) => {
        const items = [...list]
          .sort((a, z) => lastStart(z).localeCompare(lastStart(a)))
          .map(countryRow)
          .join('\n        ');

        return {
          name,
          count: list.length,
          html: `<li class="travel-group" data-continent="${escapeHtml(name)}">
        <h3 class="travel-group__name">
          ${escapeHtml(name)}<span class="travel-group__count">${list.length} 國</span>
        </h3>
        <ol class="travel-list">
          ${items}
        </ol>
      </li>`,
        };
      });

    const rows = groups.map((g) => g.html).join('\n      ');

    // 洲別篩選。只有一個洲時按鈕沒有意義，就不放。
    const tabs =
      groups.length > 1
        ? [{ name: '全部', count: visited.length }, ...groups]
            .map((g, i) => `<button type="button" class="travel-tab${i === 0 ? ' is-on' : ''}"
            data-continent="${i === 0 ? '' : escapeHtml(g.name)}" aria-pressed="${i === 0}">
            ${escapeHtml(g.name)}<span class="travel-tab__count">${g.count}</span>
          </button>`)
            .join('\n        ')
        : '';

    const stats = [
      { value: visited.length, label: '個國家' },
      ...(cityCount ? [{ value: cityCount, label: '座城市' }] : []),
      { value: visits.length, label: '趟旅程' },
      ...(latest ? [{ value: latest, label: '最近一次' }] : []),
      ...(wishlist.length ? [{ value: wishlist.length, label: '個想去' }] : []),
    ]
      .map((s) => `<div class="travel-stats__item"><strong>${escapeHtml(s.value)}</strong><span>${escapeHtml(s.label)}</span></div>`)
      .join('\n        ');

    const base = worldMapSvg(isoList);

    return `<section class="${sectionClass(b)}">
  <div class="container">
    <div class="prose prose--center">
      ${eyebrow(b.eyebrow)}
      ${heading(b.title)}
      ${b.body ? paragraphs(b.body) : ''}
    </div>

    <div class="travel-stats">
        ${stats}
    </div>

    <figure class="travel-map reveal">
      <div class="travel-map__frame" data-zoom="out">
        <div class="travel-map__scene">
          ${base}
          ${cityDots}
          ${pins}
        </div>
      </div>
      <div class="travel-map__bar" hidden>
        <span class="travel-map__where"></span>
        <button type="button" class="travel-map__back">回到世界地圖</button>
      </div>
      ${b.caption ? `<figcaption class="travel-map__caption">${inline(b.caption)}</figcaption>` : ''}
    </figure>

    ${tabs ? `<div class="travel-tabs" role="group" aria-label="依洲別篩選">
        ${tabs}
    </div>` : ''}

    ${rows ? `<ol class="travel-groups">
      ${rows}
    </ol>` : ''}
    ${b.note ? `<p class="travel-map__note">${inline(b.note)}</p>` : ''}
  </div>
</section>`;
  },

  /**
   * 時間軸。單一時間序由新到舊，左右自動交錯 —— 新增一筆只要加一行資料，
   * 位置與間距都由版面決定，不必手動排。
   */
  timeline(b) {
    const items = toArray(b.items);
    const years = [...new Set(items.map((i) => i.date.split('.')[0]))].sort().reverse();

    const list = items
      .map((item, index) => {
        const side = index % 2 === 0 ? 'left' : 'right';
        const sub = toArray(item.items);
        // tags 讓頁面能多做分類篩選（例如只看運動）。寫成字串或陣列都接受。
        const tags = (Array.isArray(item.tags) ? item.tags : item.tags ? [item.tags] : [])
          .map(String)
          .filter(Boolean);

        return `<li class="timeline__item reveal${item.highlight ? ' timeline__item--highlight' : ''}"
        data-side="${side}" data-year="${escapeHtml(item.date.split('.')[0])}"${
          tags.length ? ` data-tags="${escapeHtml(tags.join(' '))}"` : ''
        }>
      <span class="timeline__marker"></span>
      <p class="timeline__date">${escapeHtml(item.date)}</p>
      <h3 class="timeline__title">${nowrapSpans(inline(item.title))}</h3>
      ${sub.length ? `<ul class="timeline__list">${sub.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>` : ''}
    </li>`;
      })
      .join('\n    ');

    // 年份可以逐年列，也可以照 filterGroups 分成區間 —— 年份一多，
    // 一年一顆按鈕會排滿整列反而難挑。
    const groups = toArray(b.filterGroups);
    const buttons = groups.length
      ? groups
          .map(
            (g) =>
              `<button type="button" data-from="${g.from}" data-to="${g.to}" aria-pressed="false">` +
              `${escapeHtml(g.label)}</button>`
          )
          .join('\n      ')
      : years
          .map((y) => `<button type="button" data-from="${y}" data-to="${y}" aria-pressed="false">${y} 年</button>`)
          .join('\n      ');

    const filter = filterBar(b, items, { yearOf: (i) => i.date.split('.')[0] });

    return `<section class="${sectionClass(b)}"${b.anchor ? ` id="${escapeHtml(b.anchor)}"` : ''}>
  <div class="container">
    <div class="prose prose--center">
      ${eyebrow(b.eyebrow)}
      ${heading(b.title)}
      ${b.body ? paragraphs(b.body) : ''}
    </div>
    ${filter}
    <ol class="timeline">
    ${list}
    </ol>
    ${b.note ? `<p class="timeline__note">${inline(b.note)}</p>` : ''}
  </div>
</section>`;
  },

  /** 圖示牆（興趣、技能） */
  'icon-grid'(b) {
    const items = toArray(b.items)
      .map(
        (item) => `<div class="icon-grid__item reveal">
        <span class="icon-grid__badge">${icon(item.icon, { size: 28 })}</span>
        <span class="icon-grid__label">${escapeHtml(item.label)}</span>
      </div>`
      )
      .join('\n      ');

    return `<section class="${sectionClass(b)}">
  <div class="container">
    <div class="prose${b.align === 'center' ? ' prose--center' : ''}">
      ${eyebrow(b.eyebrow)}
      ${heading(b.title)}
      ${b.body ? paragraphs(b.body) : ''}
    </div>
    <div class="icon-grid">
      ${items}
    </div>
  </div>
</section>`;
  },

  /**
   * 聯絡區：左側快速聯絡資訊，右側表單（對齊原站的 QUICK ID + CONTACT ME）。
   *
   * 靜態網站本身不能寄信。設定了 endpoint 就 POST 給表單服務；沒設定時退回
   * mailto —— 送出會開啟訪客的郵件軟體並帶好內容，今天就能用，之後接上服務
   * 只要在 site.json 補一個網址，版面完全不用動。
   */
  contact(b) {
    const items = toArray(b.items)
      .map((item) => {
        const value = item.href
          ? `<a href="${escapeHtml(item.href)}">${escapeHtml(item.value)}</a>`
          : escapeHtml(item.value);
        return `<div class="contact-list__row">
        ${item.icon ? `<span class="contact-list__icon">${icon(item.icon, { size: 20 })}</span>` : ''}
        <div>
          <div class="contact-list__label">${escapeHtml(item.label)}</div>
          <div class="contact-list__value">${value}</div>
        </div>
      </div>`;
      })
      .join('\n      ');

    const endpoint = b.endpoint || '';
    const mailto = b.email ? `mailto:${b.email}` : '';
    const field = (name, label, type = 'text') =>
      `<label class="field">
          <span class="field__label">${escapeHtml(label)}</span>
          <input class="field__input" type="${type}" name="${name}" ${
            name === 'message' ? '' : 'required'
          }>
        </label>`;

    const form = b.form === false ? '' : `<form class="contact-form"${
      endpoint ? ` action="${escapeHtml(endpoint)}" method="POST"` : ` action="${escapeHtml(mailto)}" method="POST" enctype="text/plain"`
    }>
        <h3>${escapeHtml(b.formTitle ?? 'CONTACT ME')}</h3>
        <div class="contact-form__row">
          ${field('first_name', 'First Name')}
          ${field('last_name', 'Last Name')}
        </div>
        ${field('email', 'Email', 'email')}
        ${field('subject', 'Subject')}
        <label class="field">
          <span class="field__label">Message</span>
          <textarea class="field__input" name="message" rows="4"></textarea>
        </label>
        <button class="btn btn--primary" type="submit">Submit</button>
      </form>`;

    return `<section class="${sectionClass(b)}">
  <div class="container">
    <div class="contact-grid">
      <div class="contact-grid__info">
        ${eyebrow(b.eyebrow)}
        ${heading(b.title)}
        ${b.body ? paragraphs(b.body) : ''}
        <div class="contact-list">
      ${items}
        </div>
        ${
          b.social?.length
            ? `<div class="contact-follow">
          ${b.socialTitle ? `<p class="contact-follow__label">${escapeHtml(b.socialTitle)}</p>` : ''}
          ${renderSocialRow(b.social)}
        </div>`
            : ''
        }
      </div>
      ${form}
    </div>
  </div>
</section>`;
  },

  /**
   * 單集播放器。音檔仍放在 Podcast 代管商那邊（檔案很大，而且下載數要
   * 由它統計才會進 Apple / Spotify 的排行），這裡只是讓訪客不用離站就能聽。
   */
  audio(b) {
    return `<section class="${sectionClass(b, 'section--tight')}">
  <div class="container">
    <div class="player">
      ${b.src ? `<audio class="player__audio" controls preload="none" src="${escapeHtml(b.src)}"></audio>` : ''}
      ${b.note ? `<p class="player__note">${inline(b.note)}</p>` : ''}
      ${actions(b.actions)}
    </div>
  </div>
</section>`;
  },

  /** 電子報訂閱條 */
  newsletter(b) {
    const endpoint = b.endpoint || '';
    const mailto = b.email ? `mailto:${b.email}?subject=${encodeURIComponent(b.subject ?? '訂閱電子報')}` : '';
    return `<section class="${sectionClass(b, 'section--tight')}">
  <div class="container newsletter">
    <h2 class="newsletter__title">${inline(b.title)}</h2>
    <form class="newsletter__form"${
      endpoint ? ` action="${escapeHtml(endpoint)}" method="POST"` : ` action="${escapeHtml(mailto)}" method="POST" enctype="text/plain"`
    }>
      <label class="field field--inline">
        <span class="sr-only">E-mail</span>
        <input class="field__input" type="email" name="email" placeholder="E-mail" required>
      </label>
      <button class="btn btn--primary" type="submit">${escapeHtml(b.action ?? '訂閱')}</button>
    </form>
  </div>
</section>`;
  },

  /** 聯絡資訊（僅清單，無表單） */
  'contact-list'(b) {
    const items = toArray(b.items)
      .map((item) => {
        const value = item.href
          ? `<a href="${escapeHtml(item.href)}">${escapeHtml(item.value)}</a>`
          : escapeHtml(item.value);
        return `<div class="contact-list__row">
        ${item.icon ? `<span class="contact-list__icon">${icon(item.icon, { size: 20 })}</span>` : ''}
        <div>
          <div class="contact-list__label">${escapeHtml(item.label)}</div>
          <div class="contact-list__value">${value}</div>
        </div>
      </div>`;
      })
      .join('\n      ');

    return `<section class="${sectionClass(b)}">
  <div class="container">
    <div class="prose">
      ${eyebrow(b.eyebrow)}
      ${heading(b.title)}
      ${b.body ? paragraphs(b.body) : ''}
    </div>
    <div class="contact-list">
      ${items}
    </div>
  </div>
</section>`;
  },
};

export /**
 * 兩層篩選列：上排選類型（大類），下排選年份（子按鈕），兩個條件取交集。
 * 混在同一排時按鈕太多、也看不出年份和類型是兩種不同的篩法。
 * 時間軸與卡片牆共用這一份，腳本會自己找同層的 .timeline 或 .cards。
 */
function filterBar(b, items, { yearOf }) {
  if (!b.filter) return '';
  const tagDefs = toArray(b.filterTags).map((t) =>
    typeof t === 'string' ? { tag: t, label: t } : { tag: t.tag, label: t.label ?? t.tag }
  );
  const tagsOf = (i) => (Array.isArray(i.tags) ? i.tags : i.tags ? [i.tags] : []).map(String);
  const known = tagDefs.map((t) => t.tag);

  const countPlain = items.filter((i) => !tagsOf(i).some((x) => known.includes(x))).length;
  const typeButtons = [
    `<button type="button" data-type="all" aria-pressed="true">全部<span class="timeline-filter__count">${items.length}</span></button>`,
    ...(known.length && countPlain
      ? [
          `<button type="button" data-type="__plain" aria-pressed="false">書聚` +
            `<span class="timeline-filter__count">${countPlain}</span></button>`,
        ]
      : []),
    ...tagDefs
      .map((t) => {
        const n = items.filter((i) => tagsOf(i).includes(t.tag)).length;
        if (!n) return '';
        return (
          `<button type="button" data-type="${escapeHtml(t.tag)}" aria-pressed="false">` +
          `${escapeHtml(t.label)}<span class="timeline-filter__count">${n}</span></button>`
        );
      })
      .filter(Boolean),
  ].join('\n        ');

  const groups = toArray(b.filterGroups);
  const years = [...new Set(items.map(yearOf).filter(Boolean))].sort().reverse();
  const yearButtons = (groups.length
    ? groups.map((g) => ({ label: g.label, from: g.from, to: g.to }))
    : years.map((y) => ({ label: `${y} 年`, from: y, to: y }))
  )
    .map(
      (g) =>
        `<button type="button" data-from="${g.from}" data-to="${g.to}" aria-pressed="false">` +
        `${escapeHtml(g.label)}</button>`
    )
    .join('\n        ');

  const typeRow = known.length
    ? `<div class="timeline-filter__row" data-role="type">
        ${typeButtons}
      </div>`
    : '';
  const yearRow = yearButtons
    ? `<div class="timeline-filter__row" data-role="year">
        <button type="button" data-all="true" aria-pressed="true">不分年份</button>
        ${yearButtons}
      </div>`
    : '';
  if (!typeRow && !yearRow) return '';
  return `<div class="timeline-filter" role="group" aria-label="篩選條件">
      ${[typeRow, yearRow].filter(Boolean).join('\n      ')}
    </div>`;
}

const blockNames = Object.keys(blocks);

export function renderBlock(block) {
  const fn = blocks[block?.type];
  if (!fn) throw new Error(`未知的區塊型別「${block?.type}」，可用：${blockNames.join(', ')}`);
  return fn(block);
}

/* ── 頁面骨架 ─────────────────────────────────────────────── */

function renderNav(site, currentRoute) {
  const items = toArray(site.nav)
    .map((item) => {
      const current = item.href === currentRoute ? ' aria-current="page"' : '';
      return `<li><a href="${escapeHtml(item.href)}"${current}>${escapeHtml(item.label)}</a></li>`;
    })
    .join('\n          ');
  if (!items) return '';

  return `<input type="checkbox" id="nav-toggle" class="nav-toggle">
      <label for="nav-toggle" class="nav-toggle__label" aria-label="開啟選單">☰</label>
      <nav class="site-nav" aria-label="主選單">
        <ul>
          ${items}
        </ul>
      </nav>`;
}

function renderFooter(site) {
  const social = renderSocialRow(site.social, 'social-row');

  return `<footer class="site-footer">
    <div class="container site-footer__inner">
      <p>${inline(site.footer?.text ?? `© ${new Date().getFullYear()} ${site.title}`)}</p>
      ${social}
    </div>
  </footer>`;
}

/**
 * 頁面行為。刻意寫得很小且不依賴任何函式庫：
 *   - 捲動淡入。內容預設是看得見的（.no-js），只有在 JS 跑起來之後才轉為
 *     動畫呈現 —— 這樣即使腳本失效，也絕對不會有讀者看到空白頁面。
 *   - 時間軸的年份篩選。
 */
const BEHAVIOUR_SCRIPT = `<script>
  document.documentElement.classList.remove('no-js');

  (function () {
    var pending = [].slice.call(document.querySelectorAll('.reveal'));
    if (!pending.length) return;

    // 掃過一遍，把已經到達視窗下緣的項目顯示出來。
    // 不用 IntersectionObserver 當唯一機制：快速捲動或按 End 鍵時它會跳過元素，
    // 那些項目就會永遠停在透明狀態，佔著位置卻看不見。
    function sweep() {
      var limit = window.innerHeight + 80;
      pending = pending.filter(function (el) {
        if (el.getBoundingClientRect().top > limit) return true;
        el.classList.add('is-visible');
        return false;
      });
      if (!pending.length) {
        window.removeEventListener('scroll', schedule);
        window.removeEventListener('resize', schedule);
      }
    }

    var queued = false;
    function schedule() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () { queued = false; sweep(); });
    }

    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    sweep();
  })();

  document.querySelectorAll('.timeline-filter').forEach(function (group) {
    var list = group.parentElement.querySelector('.timeline, .cards');
    if (!list) return;
    var ITEM = '.timeline__item, .card';
    // 兩排各自記一個條件，顯示與否取交集。
    // 混在同一排的話，選了「講座」就看不到年份、選了年份又丟掉類型。
    var state = { type: 'all', from: null, to: null };

    function apply() {
      list.querySelectorAll(ITEM).forEach(function (item) {
        var tags = (item.dataset.tags || '').split(' ').filter(Boolean);
        var typeOk =
          state.type === 'all' ||
          (state.type === '__plain' ? tags.length === 0 : tags.indexOf(state.type) >= 0);
        var yearOk = true;
        if (state.from !== null) {
          var y = Number(item.dataset.year);
          yearOk = !(y < state.from || y > state.to);
        }
        item.hidden = !(typeOk && yearOk);
      });
      // 篩選後可見項目的順序變了，左右交錯要重算。
      // 同時強制顯示：這些項目可能從未進入過視窗、淡入動畫還沒觸發，
      // 篩選後會變成「佔著位置卻看不見」，在時間軸上留下一段空白。
      var visible = 0;
      list.querySelectorAll(ITEM).forEach(function (item) {
        if (item.hidden) return;
        item.dataset.side = visible % 2 === 0 ? 'left' : 'right';
        item.classList.add('is-visible');
        visible++;
      });
    }

    group.addEventListener('click', function (event) {
      var button = event.target.closest('button');
      if (!button) return;
      var row = button.closest('.timeline-filter__row');
      if (!row) return;
      row.querySelectorAll('button').forEach(function (b) {
        b.setAttribute('aria-pressed', String(b === button));
      });
      if (row.dataset.role === 'type') {
        state.type = button.dataset.type || 'all';
      } else if (button.dataset.all === 'true') {
        state.from = null;
        state.to = null;
      } else {
        state.from = Number(button.dataset.from);
        state.to = Number(button.dataset.to);
      }
      apply();
    });
  });

  // 卡片狀態校正：建置時算過一次，但站可能很久沒重新建置，
  // 所以載入時再用瀏覽器當下的時間對一次 data-until。
  (function () {
    var now = Date.now();
    [].forEach.call(document.querySelectorAll('[data-until]'), function (card) {
      var until = Date.parse(card.getAttribute('data-until'));
      if (isNaN(until)) return;
      var done = now > until;
      card.classList.toggle('card--highlight', !done);
      card.classList.toggle('card--done', done);
      var badge = card.querySelector('.card__badge');
      if (!badge) return;
      var label = done ? badge.getAttribute('data-done') : badge.getAttribute('data-live');
      // 結束後沒有指定文字的（例如文章的「最新」），就整顆拿掉
      if (label) badge.textContent = label;
      else { badge.remove(); card.classList.remove('card--done'); }
    });
  })();

  // 文章內的圖片點一下放大：疊一層全螢幕檢視，再點一下或按 Esc 關閉。
  (function () {
    var box = null;
    var full = null;
    var lastFocus = null;

    function build() {
      box = document.createElement('div');
      box.className = 'lightbox';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-label', '圖片檢視');
      full = document.createElement('img');
      box.appendChild(full);
      box.addEventListener('click', close);
      document.body.appendChild(box);
    }

    function open(img) {
      if (!box) build();
      full.src = img.currentSrc || img.src;
      full.alt = img.alt || '';
      lastFocus = document.activeElement;
      box.classList.add('is-open');
      document.body.style.overflow = 'hidden';
      box.focus();
    }

    function close() {
      if (!box) return;
      box.classList.remove('is-open');
      document.body.style.overflow = '';
      full.removeAttribute('src');
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }

    document.addEventListener('click', function (e) {
      var img = e.target.closest && e.target.closest('.zoomable');
      if (img) open(img);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') return close();
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var img = e.target.closest && e.target.closest('.zoomable');
      if (img) { e.preventDefault(); open(img); }
    });
  })();

  // 旅遊地圖的縮放與平移。滾輪縮放、拖曳平移、雙指捏合，點國家圖釘則直接飛到那個國家。
  //
  // 地圖、城市點、圖釘都在同一個 scene 裡，三者都是百分比定位，
  // 所以只要推一次 transform，彼此的相對位置就自動吻合，不必逐一重算座標。
  // 圖釘與城市點再反向縮放（--inv），放大後維持原本大小。
  (function () {
    var frame = document.querySelector('.travel-map__frame');
    if (!frame) return;

    var scene = frame.querySelector('.travel-map__scene');
    if (!scene) return;

    var figure = frame.closest('.travel-map') || frame.parentNode;
    var bar = figure.querySelector('.travel-map__bar');
    var where = figure.querySelector('.travel-map__where');

    var MIN_K = 1;
    var MAX_K = 40;
    var DETAIL_K = 2.2; // 放大到這個倍率才顯示沒去過的城市與城市名稱

    var k = 1;
    var tx = 0; // 位移以「場景寬度的百分比」計
    var ty = 0;

    var cities = scene.querySelectorAll('.travel-city');
    var pins = scene.querySelectorAll('.travel-pin');

    function clamp(v, lo, hi) {
      return v < lo ? lo : v > hi ? hi : v;
    }

    /** 放大後場景比框大，位移限制在「不要露出空白」的範圍內 */
    function clampPan() {
      var lo = 100 * (1 - k);
      tx = clamp(tx, lo, 0);
      ty = clamp(ty, lo, 0);
    }

    var declutterTimer = null;

    function apply(animate) {
      clampPan();
      scene.style.transition = animate ? 'transform .45s cubic-bezier(.4,0,.2,1)' : 'none';
      scene.style.transform = 'translate(' + tx + '%, ' + ty + '%) scale(' + k + ')';
      scene.style.setProperty('--inv', String(1 / k));

      frame.setAttribute('data-zoom', k > 1.02 ? 'in' : 'out');
      frame.setAttribute('data-detail', k >= DETAIL_K ? '1' : '0');

      window.clearTimeout(declutterTimer);
      declutterTimer = window.setTimeout(declutter, animate ? 480 : 120);
    }

    /**
     * 標籤避讓。城市一多，名稱就會疊在一起。依序擺放：去過的優先，
     * 位置依下、上、右、左四個方向試，四個都撞到就只留小點 ——
     * 地圖讀得清楚比列得齊全重要，完整清單在下方本來就有。
     */
    function declutter() {
      if (k < DETAIL_K) return;

      var view = frame.getBoundingClientRect();
      var placed = [];
      var PAD = 5;

      function hits(r) {
        for (var i = 0; i < placed.length; i++) {
          var q = placed[i];
          if (
            r.left - PAD < q.right && r.right + PAD > q.left &&
            r.top - PAD < q.bottom && r.bottom + PAD > q.top
          ) {
            return true;
          }
        }
        return false;
      }

      var SPOTS = ['', 'travel-city--above', 'travel-city--right', 'travel-city--left'];

      // 去過的先擺。全部先還原，否則上一輪的結果會影響這一輪的量測。
      var order = [].slice.call(cities).sort(function (a, z) {
        return (z.classList.contains('travel-city--been') ? 1 : 0) -
               (a.classList.contains('travel-city--been') ? 1 : 0);
      });

      order.forEach(function (el) {
        SPOTS.forEach(function (cls) { if (cls) el.classList.remove(cls); });
        el.classList.remove('travel-city--muted');
      });

      order.forEach(function (el) {
        var label = el.querySelector('.travel-city__name');
        if (!label) return;

        // 看不到的就不佔位置，否則框外的標籤會把框內的擠掉
        var dot = el.getBoundingClientRect();
        if (
          dot.right < view.left || dot.left > view.right ||
          dot.bottom < view.top || dot.top > view.bottom
        ) {
          el.classList.add('travel-city--muted');
          return;
        }

        for (var i = 0; i < SPOTS.length; i++) {
          SPOTS.forEach(function (cls) { if (cls) el.classList.remove(cls); });
          if (SPOTS[i]) el.classList.add(SPOTS[i]);

          var box = label.getBoundingClientRect();
          if (!hits(box)) {
            placed.push(box);
            return;
          }
        }

        SPOTS.forEach(function (cls) { if (cls) el.classList.remove(cls); });
        el.classList.add('travel-city--muted');
      });
    }

    /**
     * 自己縮放或拖曳之後，畫面已經不是當初點的那個國家了，
     * 資訊列再掛著它的名字只會誤導 —— 清掉。
     */
    function clearFocus() {
      pins.forEach(function (el) { el.classList.remove('travel-pin--focus'); });
      if (bar) bar.hidden = true;
    }

    function reset() {
      k = 1;
      tx = 0;
      ty = 0;
      pins.forEach(function (el) { el.classList.remove('travel-pin--focus'); });
      if (bar) bar.hidden = true;
      apply(true);
    }

    /** 以框內某一點為錨點縮放，那一點底下的地方不會跑掉 */
    function zoomAt(nextK, cx, cy) {
      nextK = clamp(nextK, MIN_K, MAX_K);
      if (nextK === k) return;

      // 錨點目前對應到場景上的哪個位置
      var px = (cx - tx / 100) / k;
      var py = (cy - ty / 100) / k;

      k = nextK;
      tx = 100 * (cx - k * px);
      ty = 100 * (cy - k * py);
      apply(false);
    }

    // ── 滾輪 ──────────────────────────────────────────────
    frame.addEventListener(
      'wheel',
      function (e) {
        var out = e.deltaY > 0;

        // 已經是世界視角還要再縮小，就把這次滾動讓給頁面 ——
        // 否則游標停在地圖上時整頁都捲不動
        if (out && k <= MIN_K + 0.001) return;

        e.preventDefault();

        var r = frame.getBoundingClientRect();
        var cx = (e.clientX - r.left) / r.width;
        var cy = (e.clientY - r.top) / r.height;

        var factor = Math.exp(-e.deltaY * 0.0015);
        zoomAt(k * factor, cx, cy);
        clearFocus();
      },
      { passive: false },
    );

    // ── 拖曳平移 ──────────────────────────────────────────
    var dragging = false;
    var lastX = 0;
    var lastY = 0;
    var moved = false;

    frame.addEventListener('pointerdown', function (e) {
      if (k <= MIN_K + 0.001) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      dragging = true;
      moved = false;
      lastX = e.clientX;
      lastY = e.clientY;
      frame.setPointerCapture(e.pointerId);
      frame.classList.add('is-dragging');
    });

    frame.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var r = frame.getBoundingClientRect();
      var dx = ((e.clientX - lastX) / r.width) * 100;
      var dy = ((e.clientY - lastY) / r.height) * 100;
      if (Math.abs(e.clientX - lastX) > 2 || Math.abs(e.clientY - lastY) > 2) {
        if (!moved) clearFocus();
        moved = true;
      }
      lastX = e.clientX;
      lastY = e.clientY;
      tx += dx;
      ty += dy;
      apply(false);
    });

    function endDrag(e) {
      if (!dragging) return;
      dragging = false;
      frame.classList.remove('is-dragging');
      try { frame.releasePointerCapture(e.pointerId); } catch (err) {}
    }
    frame.addEventListener('pointerup', endDrag);
    frame.addEventListener('pointercancel', endDrag);

    // ── 雙指捏合 ──────────────────────────────────────────
    var pinchStart = 0;
    var pinchK = 1;

    function spread(t) {
      var dx = t[0].clientX - t[1].clientX;
      var dy = t[0].clientY - t[1].clientY;
      return Math.sqrt(dx * dx + dy * dy);
    }

    frame.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 2) return;
      dragging = false;
      pinchStart = spread(e.touches);
      pinchK = k;
    }, { passive: true });

    frame.addEventListener('touchmove', function (e) {
      if (e.touches.length !== 2 || !pinchStart) return;
      e.preventDefault();
      var r = frame.getBoundingClientRect();
      var cx = ((e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left) / r.width;
      var cy = ((e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top) / r.height;
      zoomAt(pinchK * (spread(e.touches) / pinchStart), cx, cy);
      clearFocus();
    }, { passive: false });

    frame.addEventListener('touchend', function () { pinchStart = 0; }, { passive: true });

    // ── 點國家圖釘：直接飛到那個國家 ──────────────────────
    function flyTo(pin) {
      var x0 = parseFloat(pin.dataset.x0);
      var y0 = parseFloat(pin.dataset.y0);
      var x1 = parseFloat(pin.dataset.x1);
      var y1 = parseFloat(pin.dataset.y1);
      if (!isFinite(x0) || !isFinite(y0) || !isFinite(x1) || !isFinite(y1)) return false;

      var w = Math.abs(x1 - x0);
      var h = Math.abs(y1 - y0);

      // 國界框換算成畫面比例後，取較受限的一軸決定倍率，留一成邊距
      k = clamp(Math.min(100 / Math.max(w, 0.4), 100 / Math.max(h, 0.4)) * 0.9, 1.6, MAX_K);

      var cx = (x0 + x1) / 2 / 100;
      var cy = (y0 + y1) / 2 / 100;
      tx = 100 * (0.5 - k * cx);
      ty = 100 * (0.5 - k * cy);

      pins.forEach(function (el) {
        el.classList.toggle('travel-pin--focus', el === pin);
      });

      if (where) {
        where.innerHTML =
          '<b class="travel-map__country"></b><span class="travel-map__dates"></span>';
        where.querySelector('.travel-map__country').textContent = pin.dataset.name;
        where.querySelector('.travel-map__dates').textContent =
          pin.dataset.brief || pin.dataset.summary;
      }
      if (bar) bar.hidden = false;

      apply(true);
      return true;
    }

    figure.addEventListener('click', function (e) {
      if (e.target.closest('.travel-map__back')) {
        reset();
        return;
      }
      if (moved) return; // 剛剛是在拖曳，不是點擊

      var pin = e.target.closest('.travel-pin');
      if (!pin) return;
      e.preventDefault();
      e.stopPropagation();
      flyTo(pin);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && k > MIN_K) reset();
    });

    window.addEventListener('resize', function () {
      window.clearTimeout(declutterTimer);
      declutterTimer = window.setTimeout(declutter, 200);
    });

    apply(false);
  })();
  // 洲別篩選。「全部」不帶 data-continent，其餘各自對應一個洲。
  (function () {
    var tabs = document.querySelector('.travel-tabs');
    if (!tabs) return;
    var groups = document.querySelectorAll('.travel-group');

    tabs.addEventListener('click', function (e) {
      var btn = e.target.closest('.travel-tab');
      if (!btn) return;

      tabs.querySelectorAll('.travel-tab').forEach(function (b) {
        var on = b === btn;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', String(on));
      });

      var want = btn.dataset.continent;
      groups.forEach(function (g) {
        g.hidden = !!want && g.dataset.continent !== want;
      });
    });
  })();

  // 旅遊地圖的圖釘：桌機移過去就顯示，手機沒有 hover，所以點一下才展開。
  // 同時只開一張卡，靠近邊緣時自動往內翻，才不會被切掉。
  (function () {
    var open = null;

    function close() {
      if (!open) return;
      open.setAttribute('aria-expanded', 'false');
      open.classList.remove('travel-pin--flip-left', 'travel-pin--flip-right');
      open = null;
    }

    function show(pin) {
      close();
      pin.setAttribute('aria-expanded', 'true');
      open = pin;

      var card = pin.querySelector('.travel-pin__card');
      if (!card) return;
      var box = card.getBoundingClientRect();
      var pad = 8;
      if (box.left < pad) pin.classList.add('travel-pin--flip-left');
      else if (box.right > window.innerWidth - pad) pin.classList.add('travel-pin--flip-right');
    }

    document.addEventListener('click', function (e) {
      var frame = document.querySelector('.travel-map__frame');
      if (frame && frame.getAttribute('data-zoom') === 'in') return close();
      var pin = e.target.closest && e.target.closest('.travel-pin');
      if (!pin) return close();
      e.preventDefault();
      if (pin === open) close();
      else show(pin);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
    });

    // 鍵盤走訪時，focus 到哪一支就展開哪一支
    document.querySelectorAll('.travel-pin').forEach(function (pin) {
      pin.addEventListener('focus', function () { show(pin); });
    });
  })();
<\/script>`;

/**
 * 結構化資料（JSON-LD）。這是搜尋引擎與 AI 判斷「這個站是誰的」的主要依據：
 * Person 的 sameAs 把各社群帳號串成同一個人，文章則標明作者、日期與摘要，
 * 被引用時才有明確的出處可依。
 */
function renderJsonLd({ site, page }) {
  const url = (route) => (site.baseUrl ? new URL(route, site.baseUrl).toString() : route);

  const person = {
    '@type': 'Person',
    '@id': `${url('/')}#person`,
    name: site.title,
    url: url('/'),
    ...(site.description ? { description: site.description } : {}),
    ...(site.logo ? { image: url(site.logo) } : {}),
    ...(toArray(site.social).length
      ? { sameAs: toArray(site.social).map((s) => s.href) }
      : {}),
  };

  const graph = [person];

  if (page.layout === 'post') {
    graph.push({
      '@type': 'BlogPosting',
      headline: page.title,
      ...(page.description ? { description: page.description } : {}),
      ...(page.published ? { datePublished: page.published } : {}),
      ...(page.updated ? { dateModified: page.updated } : {}),
      ...(page.cover?.src ? { image: url(page.cover.src) } : {}),
      author: { '@id': person['@id'] },
      publisher: { '@id': person['@id'] },
      mainEntityOfPage: url(page.route),
      inLanguage: site.lang ?? 'zh-Hant',
    });
  } else if (page.episode) {
    const e = page.episode;
    graph.push({
      '@type': 'PodcastEpisode',
      name: page.title,
      ...(page.description ? { description: page.description } : {}),
      ...(e.published ? { datePublished: e.published } : {}),
      ...(e.number ? { episodeNumber: e.number } : {}),
      ...(e.image ? { image: e.image } : {}),
      ...(e.audio
        ? { associatedMedia: { '@type': 'MediaObject', contentUrl: e.audio } }
        : {}),
      partOfSeries: {
        '@type': 'PodcastSeries',
        name: e.show ?? '讀癮',
        url: url('/podcast'),
      },
      author: { '@id': person['@id'] },
      url: url(page.route),
      inLanguage: site.lang ?? 'zh-Hant',
    });
  } else if (page.podcast) {
    graph.push({
      '@type': 'PodcastSeries',
      name: page.podcast.name ?? page.title,
      ...(page.description ? { description: page.description } : {}),
      ...(page.podcast.image ? { image: url(page.podcast.image) } : {}),
      ...(page.podcast.feed ? { webFeed: page.podcast.feed } : {}),
      ...(page.podcast.sameAs?.length ? { sameAs: page.podcast.sameAs } : {}),
      author: { '@id': person['@id'] },
      url: url(page.route),
      inLanguage: site.lang ?? 'zh-Hant',
    });
  } else if (page.event) {
    // 活動頁補上 Event：Google 的活動搜尋與 AI 都靠這段判斷時間地點。
    const e = page.event;
    graph.push({
      '@type': 'Event',
      name: e.name ?? page.title,
      ...(page.description ? { description: page.description } : {}),
      ...(e.startDate ? { startDate: e.startDate } : {}),
      ...(e.endDate ? { endDate: e.endDate } : {}),
      eventStatus: 'https://schema.org/EventScheduled',
      eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
      ...(e.location ? { location: { '@type': 'Place', name: e.location } } : {}),
      ...(e.organizer ? { organizer: { '@type': 'Organization', name: e.organizer } } : {}),
      ...(e.image ? { image: url(e.image) } : {}),
      ...(e.price
        ? {
            offers: {
              '@type': 'Offer',
              price: e.price,
              priceCurrency: e.currency ?? 'TWD',
              url: url(page.route),
              availability: 'https://schema.org/InStock',
            },
          }
        : {}),
      performer: { '@id': person['@id'] },
      url: url(page.route),
      inLanguage: site.lang ?? 'zh-Hant',
    });
  } else {
    graph.push({
      '@type': 'WebSite',
      url: url('/'),
      name: site.title,
      ...(site.description ? { description: site.description } : {}),
      publisher: { '@id': person['@id'] },
      inLanguage: site.lang ?? 'zh-Hant',
    });
  }

  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })
    .replace(/</g, '\\u003C');
  return `<script type="application/ld+json">${json}</script>`;
}

export function renderPage({ site, page }) {
  const title = page.route === '/' ? site.title : `${page.title} — ${site.title}`;
  const description = page.description ?? site.description ?? '';
  const canonical = site.baseUrl ? new URL(page.route, site.baseUrl).toString() : '';
  const body = toArray(page.blocks).map(renderBlock).join('\n\n');

  const brand = site.logo
    ? image({ src: site.logo, alt: site.title })
    : escapeHtml(site.title);

  // 用陣列過濾而非行內三元運算，否則沒填的欄位會在 <head> 留下空行
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    description && `<meta name="description" content="${escapeHtml(description)}">`,
    canonical && `<link rel="canonical" href="${escapeHtml(canonical)}">`,
    '<meta property="og:type" content="website">',
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    description && `<meta property="og:description" content="${escapeHtml(description)}">`,
    canonical && `<meta property="og:url" content="${escapeHtml(canonical)}">`,
    page.image && `<meta property="og:image" content="${escapeHtml(page.image)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<link rel="stylesheet" href="${escapeHtml(site.stylesheet ?? '/assets/styles.css')}">`,
    // 2026-09-28：舊版只宣告這一個 32×32 的圖示。Safari 的書籤磚需要大圖，
    //   拿不到就退回「J」那種字母方塊 —— Robert 的原話是「又跑掉了」：
    //   圖示快取被清掉之後 Safari 沒有別的可以用，所以會反覆消失。
    //   同一支手機上的對照組 hpxkh.com 宣告了五個（含 apple-touch-icon 180×180），一直都正常。
    // ⚠️ 這些檔案本來就在網站根目錄（build.mjs 的 ROOT_FILES 白名單會複製），這裡只是把它們宣告出來。
    // ⚠️ 換圖之後要改 site.json 的 favicon 後面那個 ?v=，否則 Safari 會一直吃舊的。
    site.favicon && `<link rel="icon" href="${escapeHtml(site.favicon)}">`,
    `<link rel="icon" href="/favicon.ico" sizes="any">`,
    `<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">`,
    `<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png">`,
    `<link rel="icon" type="image/png" sizes="192x192" href="/android-chrome-192x192.png">`,
    `<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">`,
    renderJsonLd({ site, page }),
  ].filter(Boolean).join('\n  ');

  return `<!doctype html>
<html lang="${escapeHtml(site.lang ?? 'zh-Hant')}" class="no-js">
<head>
  ${head}
</head>
<body>
  <a class="skip-link" href="#main">跳到主要內容</a>

  <header class="site-header">
    <div class="container site-header__inner">
      <a class="site-brand" href="/">${brand}</a>
      ${renderNav(site, page.route)}
    </div>
  </header>

  <main id="main">
${body}
  </main>

  ${renderFooter(site)}

  ${BEHAVIOUR_SCRIPT}
</body>
</html>
`;
}
