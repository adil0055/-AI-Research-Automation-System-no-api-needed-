const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const path = require('path');
const fs = require('fs');
const { delay, retryWithBackoff } = require('./utils');

puppeteer.use(StealthPlugin());

// Persistent browser profile directory — saves login state between runs
const BROWSER_PROFILE_DIR = path.join(__dirname, '..', 'data', 'browser-profile');

class ChatGPTAutomation {
    constructor(io) {
        this.browser = null;
        this.page = null;
        this.io = io; // Socket.IO for real-time updates
        this.isLoggedIn = false;
    }

    emit(event, data) {
        if (this.io) {
            this.io.emit(event, data);
        }
    }

    async initialize() {
        this.emit('log', { type: 'info', message: '🚀 Launching browser for ChatGPT...' });

        // Ensure profile directory exists
        if (!fs.existsSync(BROWSER_PROFILE_DIR)) {
            fs.mkdirSync(BROWSER_PROFILE_DIR, { recursive: true });
        }

        this.emit('log', { type: 'info', message: '💾 Using persistent browser profile (login saved between runs)' });

        this.browser = await puppeteer.launch({
            headless: false,
            defaultViewport: null,
            userDataDir: BROWSER_PROFILE_DIR, // <-- This saves the entire session!
            args: [
                '--start-maximized',
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-blink-features=AutomationControlled',
                '--window-size=1280,900'
            ],
            ignoreDefaultArgs: ['--enable-automation'],
        });

        this.page = (await this.browser.pages())[0];

        // Set a realistic user agent
        await this.page.setUserAgent(
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        );
    }

    async login() {
        this.emit('log', { type: 'info', message: '🔐 Navigating to ChatGPT...' });

        await this.page.goto('https://chatgpt.com/', {
            waitUntil: 'networkidle2',
            timeout: 60000
        });

        await delay(3000);

        // Check if already logged in
        const isAlreadyLoggedIn = await this.checkIfLoggedIn();
        if (isAlreadyLoggedIn) {
            this.emit('log', { type: 'success', message: '✅ Already logged in to ChatGPT!' });
            this.isLoggedIn = true;
            return;
        }

        // Need manual login
        this.emit('log', {
            type: 'warning',
            message: '⚠️ Please log in to ChatGPT manually in the browser window. Click "Log in" and sign in with your Google account. The system will detect when you\'re logged in.'
        });
        this.emit('status', { phase: 'waiting_login', message: 'Waiting for manual ChatGPT login...' });

        // Wait for login (poll every 3 seconds for up to 5 minutes)
        const maxWait = 300000; // 5 minutes
        const startTime = Date.now();

        while (Date.now() - startTime < maxWait) {
            await delay(3000);
            const loggedIn = await this.checkIfLoggedIn();
            if (loggedIn) {
                this.emit('log', { type: 'success', message: '✅ Successfully logged in to ChatGPT!' });
                this.isLoggedIn = true;

                this.emit('log', { type: 'info', message: '💾 Session saved in browser profile — no login needed next time!' });
                return;
            }
        }

        throw new Error('Login timeout: Please log in within 5 minutes.');
    }

    async checkIfLoggedIn() {
        try {
            const result = await this.page.evaluate(() => {
                // Strategy 1: Check for the chat input area (multiple possible selectors)
                const inputSelectors = [
                    '#prompt-textarea',
                    'div[contenteditable="true"]',
                    'textarea',
                    'div[id*="prompt"]',
                    'p[data-placeholder="Ask anything"]',
                    'div[data-placeholder]'
                ];
                let hasInput = false;
                for (const sel of inputSelectors) {
                    if (document.querySelector(sel)) {
                        hasInput = true;
                        break;
                    }
                }

                // Strategy 2: Check for sidebar elements that only appear when logged in
                const sidebarSelectors = [
                    'nav',
                    'a[href*="new-chat"]',
                    'button[aria-label*="New"]',
                ];
                let hasSidebar = false;
                for (const sel of sidebarSelectors) {
                    if (document.querySelector(sel)) {
                        hasSidebar = true;
                        break;
                    }
                }

                // Strategy 3: Check for text content that indicates logged-in state
                const bodyText = document.body.innerText || '';
                const hasLoggedInText = bodyText.includes('New chat') ||
                    bodyText.includes('Ask anything') ||
                    bodyText.includes('What are you working on') ||
                    bodyText.includes('ChatGPT');

                // Strategy 4: Check there's NO login/signup button
                const hasLoginBtn = bodyText.includes('Log in') && bodyText.includes('Sign up');

                // Log debug info
                console.log('Login check:', { hasInput, hasSidebar, hasLoggedInText, hasLoginBtn });

                return (hasInput || hasSidebar) && hasLoggedInText && !hasLoginBtn;
            });

            this.emit('log', { type: 'info', message: `🔍 Login check result: ${result}` });
            return result;
        } catch (e) {
            this.emit('log', { type: 'warning', message: `⚠️ Login check error: ${e.message}` });
            return false;
        }
    }

    async sendMessage(message) {
        if (!this.isLoggedIn) {
            throw new Error('Not logged in to ChatGPT');
        }

        this.emit('log', { type: 'info', message: `💬 Sending message to ChatGPT (${message.substring(0, 80)}...)` });

        // Wait for chat input to be available
        await delay(2000);

        // Find the input area using multiple strategies
        const inputFound = await this.page.evaluate(() => {
            const selectors = [
                '#prompt-textarea',
                'div[contenteditable="true"]',
                'textarea',
                'div[id*="prompt"]',
                'p[data-placeholder="Ask anything"]'
            ];
            for (const sel of selectors) {
                const el = document.querySelector(sel);
                if (el) return sel;
            }
            return null;
        });

        if (!inputFound) {
            throw new Error('Could not find ChatGPT input field');
        }

        this.emit('log', { type: 'info', message: `📝 Found input field: ${inputFound}` });

        // Click on the input area to focus it
        const inputElement = await this.page.$(inputFound);
        await inputElement.click();
        await delay(500);

        // Use clipboard API to paste the message (most reliable for contenteditable)
        await this.page.evaluate(async (msg) => {
            // Try to use clipboard API
            try {
                await navigator.clipboard.writeText(msg);
            } catch (e) {
                // Fallback: create a temporary textarea to copy from
                const temp = document.createElement('textarea');
                temp.value = msg;
                document.body.appendChild(temp);
                temp.select();
                document.execCommand('copy');
                document.body.removeChild(temp);
            }
        }, message);

        // Paste using Ctrl+V
        await this.page.keyboard.down('Control');
        await this.page.keyboard.press('v');
        await this.page.keyboard.up('Control');
        await delay(1000);

        // Verify text was pasted
        const pastedText = await this.page.evaluate((sel) => {
            const el = document.querySelector(sel);
            return (el?.textContent || el?.value || '').trim();
        }, inputFound);

        if (!pastedText || pastedText.length < 5) {
            // Fallback: type directly into the element
            this.emit('log', { type: 'warning', message: '⚠️ Clipboard paste failed, trying direct input...' });
            await this.page.evaluate((msg, sel) => {
                const el = document.querySelector(sel);
                if (el) {
                    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
                        el.value = msg;
                    } else {
                        // For contenteditable divs
                        el.focus();
                        el.innerHTML = `<p>${msg}</p>`;
                    }
                    // Dispatch input event to notify React
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }, message, inputFound);
            await delay(1000);
        }

        // Try to send: find and click send button, or press Enter
        const sendBtnSelectors = [
            'button[data-testid="send-button"]',
            'button[aria-label="Send prompt"]',
            'button[aria-label="Send"]',
            'button.send-button',
        ];

        let sent = false;
        for (const sel of sendBtnSelectors) {
            const btn = await this.page.$(sel);
            if (btn) {
                const isDisabled = await this.page.evaluate(el => el.disabled, btn);
                if (!isDisabled) {
                    await btn.click();
                    sent = true;
                    this.emit('log', { type: 'info', message: `📤 Clicked send button: ${sel}` });
                    break;
                }
            }
        }

        if (!sent) {
            // Fallback: try pressing Enter
            this.emit('log', { type: 'info', message: '📤 No send button found, pressing Enter...' });
            await this.page.keyboard.press('Enter');
        }

        this.emit('log', { type: 'info', message: '⏳ Waiting for ChatGPT response...' });

        // Wait for the response to complete
        const response = await this.waitForResponse();
        return response;
    }

    async waitForResponse(timeout = 180000) {
        const startTime = Date.now();

        // Wait a bit for the response to start generating
        await delay(5000);

        let lastResponseText = '';
        let stableCount = 0;
        const stableThreshold = 4; // Need 4 consecutive stable checks (8 seconds stable)

        while (Date.now() - startTime < timeout) {
            await delay(2000);

            // Check if response is still generating
            const isGenerating = await this.page.evaluate(() => {
                // Check for stop/cancel button (appears while generating)
                const stopSelectors = [
                    'button[aria-label="Stop generating"]',
                    'button[aria-label="Stop streaming"]',
                    'button[data-testid="stop-button"]',
                    'button[aria-label="Stop"]'
                ];
                for (const sel of stopSelectors) {
                    if (document.querySelector(sel)) return true;
                }

                // Check for streaming indicators  
                const streamingSelectors = [
                    '.result-streaming',
                    '.streaming',
                    '[data-is-streaming="true"]',
                    '.animate-pulse'
                ];
                for (const sel of streamingSelectors) {
                    if (document.querySelector(sel)) return true;
                }

                return false;
            });

            // Get the latest response text using multiple strategies
            // IMPORTANT: use innerText (not textContent) to preserve line breaks!
            const currentResponse = await this.page.evaluate(() => {
                // Strategy 1: data-message-author-role attribute
                const messages1 = document.querySelectorAll('[data-message-author-role="assistant"]');
                if (messages1.length > 0) {
                    return messages1[messages1.length - 1].innerText || '';
                }

                // Strategy 2: markdown class containers
                const markdownEls = document.querySelectorAll('.markdown, .prose');
                if (markdownEls.length > 0) {
                    return markdownEls[markdownEls.length - 1].innerText || '';
                }

                // Strategy 3: look for message containers with agent/assistant classes
                const agentMsgs = document.querySelectorAll('[class*="agent"], [class*="assistant"], [class*="response"]');
                if (agentMsgs.length > 0) {
                    return agentMsgs[agentMsgs.length - 1].innerText || '';
                }

                // Strategy 4: look for article elements (ChatGPT uses them for messages)
                const articles = document.querySelectorAll('article');
                if (articles.length > 0) {
                    return articles[articles.length - 1].innerText || '';
                }

                // Strategy 5: look for conversation turn divs
                const turns = document.querySelectorAll('[data-testid*="conversation-turn"]');
                if (turns.length > 0) {
                    return turns[turns.length - 1].innerText || '';
                }

                return '';
            });

            const elapsed = Math.round((Date.now() - startTime) / 1000);

            if (!isGenerating && currentResponse.length > 0) {
                if (currentResponse === lastResponseText) {
                    stableCount++;
                    if (stableCount >= stableThreshold) {
                        this.emit('log', { type: 'success', message: `✅ ChatGPT response received! (${elapsed}s, ${currentResponse.length} chars)` });
                        return currentResponse.trim();
                    }
                } else {
                    stableCount = 0;
                }
            } else {
                stableCount = 0;
                if (elapsed % 10 === 0) {
                    this.emit('log', { type: 'info', message: `⏳ Still waiting for response... (${elapsed}s)` });
                }
            }

            lastResponseText = currentResponse;
        }

        // If timeout, return whatever we have
        if (lastResponseText) {
            this.emit('log', { type: 'warning', message: '⚠️ Response may be incomplete (timeout).' });
            return lastResponseText.trim();
        }

        throw new Error('Timeout waiting for ChatGPT response');
    }

    async startNewChat() {
        this.emit('log', { type: 'info', message: '🆕 Starting new ChatGPT conversation...' });

        // Most reliable: just navigate to the root URL
        await this.page.goto('https://chatgpt.com/', {
            waitUntil: 'networkidle2',
            timeout: 30000
        });
        await delay(3000);

        // Verify we're on a new chat page
        const onNewChat = await this.page.evaluate(() => {
            const bodyText = document.body.innerText || '';
            return bodyText.includes('Ask anything') ||
                bodyText.includes('What are you working on') ||
                bodyText.includes('How can I help');
        });

        if (!onNewChat) {
            this.emit('log', { type: 'warning', message: '⚠️ May not be on new chat page, continuing anyway...' });
        }
    }

    async breakIntoSearchQueries(userInput) {
        const prompt = `I need you to break down the following request into multiple single-line sentences that are suitable for Google search. Each sentence should be a specific, searchable query that covers one aspect of the request. Format them as a numbered list.

Important rules:
- Provide between 5 and 8 search queries maximum (no more than 8)
- Each sentence must be concise and search-engine friendly (under 35 words)
- Cover the request step by step, phase by phase
- Include technical terms that would yield good search results
- Don't use vague or general statements
- Each query should be independently searchable

Request: "${userInput}"

Please provide ONLY the numbered list of search queries (max 8), nothing else.`;

        await this.startNewChat();
        const response = await this.sendMessage(prompt);

        // Debug: log first 300 chars of raw response
        this.emit('log', {
            type: 'info',
            message: `📄 Raw response (first 300 chars): ${response.substring(0, 300)}`
        });

        let queries = [];

        // ═══ STRATEGY 0 (BEST): Extract <li> elements directly from the DOM ═══
        // ChatGPT renders numbered lists as <ol><li> — CSS adds the numbers, not text.
        // So we must query the DOM for list items directly.
        this.emit('log', { type: 'info', message: '🔍 Extracting list items from ChatGPT DOM...' });

        const domListItems = await this.page.evaluate(() => {
            // Find the last assistant message container
            let container = null;

            // Try multiple selectors to find the response container
            const selectors = [
                '[data-message-author-role="assistant"]:last-of-type',
                '.markdown:last-of-type',
                '.prose:last-of-type',
                'article:last-of-type',
                '[data-testid*="conversation-turn"]:last-of-type'
            ];

            for (const sel of selectors) {
                const els = document.querySelectorAll(sel);
                if (els.length > 0) {
                    container = els[els.length - 1];
                    break;
                }
            }

            if (!container) {
                // Last resort: use the whole page body
                container = document.body;
            }

            // Extract all list items
            const listItems = container.querySelectorAll('li');
            if (listItems.length > 0) {
                return Array.from(listItems).map(li => li.innerText.trim());
            }

            // Try ordered lists specifically
            const olItems = container.querySelectorAll('ol li');
            if (olItems.length > 0) {
                return Array.from(olItems).map(li => li.innerText.trim());
            }

            return [];
        });

        if (domListItems.length > 0) {
            this.emit('log', { type: 'success', message: `✅ Found ${domListItems.length} list items directly from DOM!` });
            queries = domListItems.filter(q => q.length > 5 && q.length < 300);
        }

        // ═══ STRATEGY 1: Try splitting text by newlines ═══
        if (queries.length === 0) {
            this.emit('log', { type: 'info', message: '🔄 Trying text-based parsing (newline split)...' });
            const lines = response.split('\n').filter(line => {
                return line.trim().match(/^\d+[\.\)]\s+/);
            });

            if (lines.length > 0) {
                queries = lines.map(line => {
                    return line.replace(/^\s*\d+[\.\)]\s+/, '').replace(/["\u201C\u201D\u201E]/g, '').trim();
                }).filter(q => q.length > 5);
            }
        }

        // ═══ STRATEGY 2: Regex match numbered patterns anywhere ═══
        if (queries.length === 0) {
            this.emit('log', { type: 'info', message: '🔄 Trying regex pattern matching...' });
            const matches = response.match(/\d+[\.\)]\s+[^0-9]+?(?=\d+[\.\)]|$)/g);
            if (matches && matches.length > 0) {
                queries = matches.map(m => {
                    return m.replace(/^\d+[\.\)]\s+/, '').replace(/["\u201C\u201D\u201E]/g, '').trim();
                }).filter(q => q.length > 5);
            }
        }

        // ═══ STRATEGY 3: Split by number delimiters ═══
        if (queries.length === 0) {
            this.emit('log', { type: 'info', message: '🔄 Trying number delimiter split...' });
            const parts = response.split(/(?=\b\d+[\.\)]\s)/);
            queries = parts
                .map(p => p.replace(/^\d+[\.\)]\s+/, '').trim())
                .filter(q => q.length > 10 && q.length < 200)
                .filter(q => !q.includes('Important rules') && !q.includes('Request:'));
        }

        // ═══ STRATEGY 4: Last resort — split by sentences ═══
        if (queries.length === 0) {
            this.emit('log', { type: 'warning', message: '⚠️ All parsing failed, splitting by sentences as last resort...' });
            queries = response
                .split(/[.!?]+/)
                .map(s => s.trim())
                .filter(s => s.length > 15 && s.length < 150)
                .slice(0, 10);
        }

        this.emit('log', {
            type: 'success',
            message: `📋 Generated ${queries.length} search queries from your request.`
        });

        // Log all queries
        queries.forEach((q, i) => {
            this.emit('log', { type: 'info', message: `  ${i + 1}. ${q}` });
        });

        return queries;
    }

    async summarizeResults(sentence, scrapedContent) {
        const prompt = `I've searched Google for: "${sentence}"

Here are the results I found:

${scrapedContent}

Please summarize these results into a clear, actionable summary. Focus on:
- Key steps and procedures
- Important technical details
- Best practices mentioned
- Code examples if relevant

This should be the format of your response:
sxmry = [place your complete single paragraph response here(shouldnt be more than 500 words)]`;

        const response = await this.sendMessage(prompt);
        return response;
    }

    async validateImplementation(sentenceSummary, antigravityResult) {
        const prompt = `I asked Antigravity IDE to implement something based on this research:

Research Summary: ${sentenceSummary}

Antigravity's Implementation Result: ${antigravityResult}

Question: Is this implementation correct and complete based on the research? Do you see any issues or missing parts?

Rules for your response:
- If the implementation is correct and no changes are needed, respond with ONLY the single word: no
- If changes are needed, start your response with "yes" and then explain what changes are needed in detail.`;

        const response = await this.sendMessage(prompt);
        return response;
    }

    async close() {
        if (this.browser) {
            // Profile is saved automatically via userDataDir
            await this.browser.close();
            this.browser = null;
            this.page = null;
        }
    }
}

module.exports = ChatGPTAutomation;
