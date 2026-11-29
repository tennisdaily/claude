// Génère une vraie page HTML par article (articles/<titre>.html) + sitemap.xml.
// Google reçoit ainsi le titre et le texte directement, sans attendre le JavaScript.
// Lancé automatiquement par .github/workflows/sitemap.yml (aucune installation à faire).
//
// Le design vient de article.html : si tu le modifies, les pages suivent.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'articles');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

// On réutilise les fonctions de site.js (slug, mise en forme) : rendu identique au site.
const site = vm.createContext({
    supabase: { createClient: () => ({ auth: { onAuthStateChange() {} } }) },
    document: { addEventListener() {} }
});
vm.runInContext(read('site.js') + '\nthis.config = { SITE_URL, SUPABASE_URL, SUPABASE_KEY };', site);
const { SITE_URL, SUPABASE_URL, SUPABASE_KEY } = site.config;
const { slugify, escapeHtml, formatArticleContent, plainPreview, categoryChipClass, articleBodyHtml } = site;

async function fetchArticles() {
    const all = [];
    for (let offset = 0; ; ) {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/articles?select=*&order=id.desc&limit=500&offset=${offset}`, {
            headers: { apikey: SUPABASE_KEY }
        });
        if (!res.ok) throw new Error(`Supabase a répondu ${res.status} : ${await res.text()}`);
        const batch = await res.json();
        if (!batch.length) return all;
        all.push(...batch);
        offset += batch.length;
    }
}

function toIsoDate(frenchDate) {
    const mois = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
    const m = /^(\d{1,2})(?:er)?\s+(\S+)\s+(\d{4})$/i.exec((frenchDate || '').trim());
    const month = m ? mois.indexOf(m[2].toLowerCase()) + 1 : 0;
    return month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

// Remplace un morceau du modèle ; s'arrête avec un message clair s'il a disparu.
function swap(html, pattern, value) {
    if (!pattern.test(html)) throw new Error(`article.html a changé : élément introuvable ${pattern}`);
    return html.replace(pattern, () => value);
}
const byId = id => new RegExp(`<(\\w+)[^>]*\\bid="${id}"[^>]*>[\\s\\S]*?</\\1>`);
const tagById = id => new RegExp(`<(?:meta|link)\\b[^>]*\\bid="${id}"[^>]*>`);

function relatedCard(a) {
    const img = a.image
        ? `<img src="${escapeHtml(a.image)}" alt="${escapeHtml(a.title)}" style="object-position:${escapeHtml(a.image_position || 'center center')}" loading="lazy">`
        : `<div class="w-full h-full flex items-center justify-center text-emerald-200"><span class="icon-svg text-3xl" data-icon="tennisBall"></span></div>`;
    return `<a href="/articles/${a.slug}.html" class="article-card" style="text-decoration:none;color:inherit;">
        <div class="card-media">${img}</div>
        <div class="card-body">
            <span class="score-chip ${categoryChipClass(a.category)}"><span class="dot"></span>${escapeHtml(a.category)}</span>
            <h3 class="card-title">${escapeHtml(a.title)}</h3>
        </div>
    </a>`;
}

function buildPage(template, art, all) {
    const url = `${SITE_URL}/articles/${art.slug}.html`;
    const title = escapeHtml(`${art.title} — Deuce Actu`);
    const description = escapeHtml(plainPreview(art.content).slice(0, 160));
    const image = art.image || `${SITE_URL}/rect1.svg`;
    const iso = toIsoDate(art.date);
    const meta = (id, attr, value) => [tagById(id), `<meta ${attr} id="${id}" content="${value}">`];

    const jsonLd = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'NewsArticle',
        headline: art.title,
        image: [image],
        datePublished: iso || undefined,
        author: { '@type': 'Organization', name: 'Deuce Actu', url: `${SITE_URL}/a-propos.html` },
        publisher: { '@type': 'Organization', name: 'Deuce Actu' },
        mainEntityOfPage: url,
        articleSection: art.category,
        description: plainPreview(art.content).slice(0, 200)
    }).replace(/</g, '\\u003c');

    let html = template;
    // <base> : les liens relatifs (styles.css, menu...) continuent de fonctionner depuis /articles/
    html = swap(html, /<meta charset="UTF-8">/, '<meta charset="UTF-8">\n    <base href="/">');
    html = swap(html, byId('page-title'), `<title id="page-title">${title}</title>`);
    for (const [pattern, value] of [
        meta('meta-description', 'name="description"', description),
        meta('og-title', 'property="og:title"', title),
        meta('og-description', 'property="og:description"', description),
        meta('og-url', 'property="og:url"', url),
        meta('og-image', 'property="og:image"', escapeHtml(image)),
        meta('twitter-title', 'name="twitter:title"', title),
        meta('twitter-description', 'name="twitter:description"', description),
        meta('twitter-image', 'name="twitter:image"', escapeHtml(image)),
        [tagById('canonical-link'), `<link rel="canonical" id="canonical-link" href="${url}">`]
    ]) html = swap(html, pattern, value);
    html = swap(html, /<\/head>/, `    <script type="application/ld+json" id="article-schema">${jsonLd}</script>\n</head>`);

    html = swap(html, /<div id="article-loading"[\s\S]*?<\/div>/, '<div id="article-loading" class="hidden"></div>');
    html = swap(html, /<article id="article-wrap" class="hidden">/, '<article id="article-wrap">');
    html = swap(html, /<span id="article-chip"[^>]*><\/span>/,
        `<span id="article-chip" class="score-chip ${categoryChipClass(art.category)} mb-4"><span class="dot"></span>${escapeHtml(art.category)}</span>`);
    html = swap(html, /(<h1 id="article-title"[^>]*>)<\/h1>/,
        template.match(/<h1 id="article-title"[^>]*>/)[0] + escapeHtml(art.title) + '</h1>');
    html = swap(html, /<span id="article-date"><\/span>/, `<span id="article-date">${escapeHtml(art.date || '')}</span>`);
    if (art.image) {
        html = swap(html, /<div id="article-media" class="article-hero mb-8"><\/div>/,
            `<div id="article-media" class="article-hero mb-8"><img src="${escapeHtml(art.image)}" alt="${escapeHtml(art.title)}" style="object-position:${escapeHtml(art.image_position || 'center center')}"></div>`);
    }
    html = swap(html, /<div id="article-content" class="article-body"><\/div>/,
        `<div id="article-content" class="article-body">${articleBodyHtml(art.content)}</div>`);

    // « À lire aussi » écrit en dur : Google peut passer d'un article à l'autre.
    const related = all.filter(a => a.category === art.category && a.id !== art.id).slice(0, 3);
    if (related.length) {
        html = swap(html, /<div id="related-wrap" class="mt-14 hidden">/, '<div id="related-wrap" class="mt-14">');
        html = swap(html, /(<div id="related-grid"[^>]*>)<\/div>/,
            template.match(/<div id="related-grid"[^>]*>/)[0] + related.map(relatedCard).join('') + '</div>');
    }
    return swap(html, /<script src="site\.js"><\/script>/,
        `<script>window.STATIC_ARTICLE_ID = ${Number(art.id)};</script>\n    <script src="site.js"></script>`);
}

function buildSitemap(articles) {
    const pages = ['', 'atp.html', 'wta.html', 'itf.html', 'divers.html', 'a-propos.html', 'contact.html', 'confidentialite.html', 'mentions-legales.html'];
    const urls = [
        ...pages.map(p => ({ loc: `${SITE_URL}/${p}` })),
        ...articles.map(a => ({ loc: `${SITE_URL}/articles/${a.slug}.html`, lastmod: toIsoDate(a.date) }))
    ];
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        urls.map(u => `  <url>\n    <loc>${u.loc}</loc>${u.lastmod ? `\n    <lastmod>${u.lastmod}</lastmod>` : ''}\n  </url>`).join('\n') +
        '\n</urlset>\n';
}

async function main() {
    const articles = await fetchArticles();
    // Sécurité : une réponse vide (panne, droits Supabase) ne doit pas effacer toutes les pages.
    if (!articles.length) throw new Error('Aucun article reçu : rien n\'a été modifié.');

    const used = new Set();
    for (const a of articles) {
        let slug = slugify(a.title) || `article-${a.id}`;
        if (used.has(slug)) slug += `-${a.id}`; // deux titres identiques
        used.add(slug);
        a.slug = slug;
    }

    const template = read('article.html');
    const pages = articles.map(a => [`${a.slug}.html`, buildPage(template, a, articles)]);

    // On repart d'un dossier propre : les articles supprimés ou renommés disparaissent.
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT);
    for (const [file, html] of pages) fs.writeFileSync(path.join(OUT, file), html);
    fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), buildSitemap(articles));
    console.log(`${pages.length} pages d'articles générées + sitemap.xml`);
}

main().catch(err => { console.error(err.message); process.exit(1); });
