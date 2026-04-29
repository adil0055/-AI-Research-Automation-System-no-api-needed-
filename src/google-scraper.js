const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const cheerio = require('cheerio');
const { JSDOM } = require('jsdom');
const { Readability } = require('@mozilla/readability');
const { delay, cleanText, truncateText, retryWithBackoff } = require('./utils');

puppeteer.use(StealthPlugin());

class GoogleScraper {
    constructor(io) {
        this.browser = null;
        this.page = null;
        this.io = io;
    }

    emit(event, data) {
        if (this.io) {
            this.io.emit(event, data);
        }
    }

    async initialize() {
        this.emit('log', { type: 'info', message: '🔍 Launching browser for Google Search...' });

        // MUST use non-headless mode — Google blocks headless Chrome with CAPTCHA
        this.browser = await puppeteer.launch({
            headless: false,
            defaultViewport: null,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-blink-features=AutomationControlled',
                '--lang=en-US',
                '--window-size=1100,700',
                '--window-position=50,50'
            ],
            ignoreDefaultArgs: ['--enable-automation'],
        });

        this.page = (await this.browser.pages())[0];

        await this.page.setUserAgent(
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        );

        // Set extra headers to look more like a real browser
        await this.page.setExtraHTTPHeaders({
            'Accept-Language': 'en-US,en;q=0.9',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        });
    }

    async searchGoogle(query, maxResults = 5) {
        this.emit('log', { type: 'info', message: `🔎 Searching Google: "${query}"` });

        const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}&num=${maxResults + 5}&hl=en`;

        await retryWithBackoff(async () => {
            await this.page.goto(searchUrl, {
                waitUntil: 'networkidle2',
                timeout: 30000
            });
        });

        await delay(2000);

        // Check if Google is showing a CAPTCHA or consent page
        const pageContent = await this.page.evaluate(() => document.body.innerText);
        if (pageContent.includes('unusual traffic') || pageContent.includes('not a robot')) {
            this.emit('log', { type: 'warning', message: '⚠️ Google CAPTCHA detected! Waiting 10s and retrying...' });
            await delay(10000);
        }

        // Extract search results using page.evaluate (much more reliable than Cheerio)
        const results = await this.page.evaluate((max) => {
            const items = [];

            // Strategy 1: Find all result containers using multiple selectors
            const resultSelectors = [
                'div.g',                        // Classic Google result
                'div[data-sokoban-container]',   // Alternative container
                'div.tF2Cxc',                    // Another result wrapper
                'div.yuRUbf',                    // Link container
            ];

            // Try to get results from the main search area
            const searchContainer = document.querySelector('#search, #rso, #main');
            if (!searchContainer) return items;

            // Find all links with h3 headings (this is the most reliable pattern)
            const allH3Links = searchContainer.querySelectorAll('a h3, a > h3');

            for (const h3 of allH3Links) {
                if (items.length >= max) break;

                const link = h3.closest('a');
                if (!link) continue;

                const href = link.href;
                if (!href || !href.startsWith('http') || href.includes('google.com') || href.includes('youtube.com/redirect')) continue;

                const title = h3.innerText.trim();
                if (!title) continue;

                // Get snippet: look in parent containers for description text
                let snippet = '';
                let parent = link.closest('div.g') || link.closest('[data-sokoban-container]') || link.parentElement?.parentElement?.parentElement;

                if (parent) {
                    // Look for snippet in various possible containers
                    const snippetSelectors = [
                        'div[data-sncf]',       // Snippet container
                        'div.VwiC3b',            // Classic snippet
                        'span.aCOpRe',           // Alternative snippet
                        'div.s3v9rd',            // Another snippet class
                        'div[style*="-webkit-line-clamp"]', // Modern clamp-style snippets
                    ];

                    for (const sel of snippetSelectors) {
                        const snippetEl = parent.querySelector(sel);
                        if (snippetEl) {
                            snippet = snippetEl.innerText.trim();
                            break;
                        }
                    }

                    // Fallback: get the last large text block in the parent
                    if (!snippet) {
                        const allDivs = parent.querySelectorAll('div, span');
                        for (const div of allDivs) {
                            const text = div.innerText?.trim();
                            if (text && text.length > 50 && text.length < 500 && text !== title) {
                                snippet = text;
                                break;
                            }
                        }
                    }
                }

                // Avoid duplicates
                if (items.some(item => item.link === href)) continue;

                items.push({ title, link: href, snippet });
            }

            // Strategy 2 fallback: if no results found via h3, try a broader approach
            if (items.length === 0) {
                const allLinks = searchContainer.querySelectorAll('a[href^="http"]');
                for (const link of allLinks) {
                    if (items.length >= max) break;
                    const href = link.href;
                    if (href.includes('google.com') || href.includes('googleapis')) continue;

                    const text = link.innerText.trim();
                    if (text && text.length > 10 && text.length < 200) {
                        if (!items.some(item => item.link === href)) {
                            items.push({ title: text, link: href, snippet: '' });
                        }
                    }
                }
            }

            return items;
        }, maxResults);

        this.emit('log', {
            type: results.length > 0 ? 'success' : 'warning',
            message: `📊 Found ${results.length} search results for: "${query.substring(0, 50)}..."`
        });

        // Debug: if 0 results, log what Google showed
        if (results.length === 0) {
            const debugInfo = await this.page.evaluate(() => {
                const body = document.body.innerText.substring(0, 500);
                const h3Count = document.querySelectorAll('h3').length;
                const linkCount = document.querySelectorAll('a[href^="http"]').length;
                const title = document.title;
                return { body, h3Count, linkCount, title };
            });
            this.emit('log', {
                type: 'warning',
                message: `🐛 Debug: page title="${debugInfo.title}", h3s=${debugInfo.h3Count}, links=${debugInfo.linkCount}`
            });
            this.emit('log', {
                type: 'warning',
                message: `🐛 Page text: ${debugInfo.body.substring(0, 200)}`
            });
        }

        return results;
    }

    async scrapePageContent(url) {
        this.emit('log', { type: 'info', message: `📄 Scraping: ${url.substring(0, 60)}...` });

        let page;
        try {
            page = await this.browser.newPage();
            await page.setUserAgent(
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
            );

            await page.goto(url, {
                waitUntil: 'domcontentloaded',
                timeout: 15000
            });

            await delay(2000);

            const html = await page.content();

            // Use Readability to extract main content
            const dom = new JSDOM(html, { url });
            const reader = new Readability(dom.window.document);
            const article = reader.parse();

            if (article && article.textContent) {
                const content = cleanText(article.textContent);
                return truncateText(content, 4000);
            }

            // Fallback: extract text from body
            const $ = cheerio.load(html);
            $('script, style, nav, header, footer, aside, .ad, .sidebar').remove();
            const bodyText = cleanText($('body').text());
            return truncateText(bodyText, 4000);

        } catch (error) {
            this.emit('log', {
                type: 'warning',
                message: `⚠️ Failed to scrape ${url.substring(0, 40)}...: ${error.message}`
            });
            return null;
        } finally {
            if (page) {
                try { await page.close(); } catch (e) { /* ignore */ }
            }
        }
    }

    async searchAndScrape(query, maxResults = 5) {
        const searchResults = await this.searchGoogle(query, maxResults);

        // Scrape content from each result in parallel (max 3 at once)
        const scrapedResults = [];
        const batchSize = 3;

        for (let i = 0; i < searchResults.length; i += batchSize) {
            const batch = searchResults.slice(i, i + batchSize);
            const batchResults = await Promise.all(
                batch.map(async (result) => {
                    const content = await this.scrapePageContent(result.link);
                    return {
                        ...result,
                        content: content || result.snippet
                    };
                })
            );
            scrapedResults.push(...batchResults);
        }

        // Format results for ChatGPT
        let formattedContent = '';
        scrapedResults.forEach((result, index) => {
            formattedContent += `\n--- Result ${index + 1} ---\n`;
            formattedContent += `Title: ${result.title}\n`;
            formattedContent += `URL: ${result.link}\n`;
            formattedContent += `Snippet: ${result.snippet}\n`;
            formattedContent += `Content: ${result.content}\n`;
        });

        return {
            query,
            results: scrapedResults,
            formattedContent: truncateText(formattedContent, 12000)
        };
    }

    async close() {
        if (this.browser) {
            await this.browser.close();
            this.browser = null;
        }
    }
}

module.exports = GoogleScraper;
