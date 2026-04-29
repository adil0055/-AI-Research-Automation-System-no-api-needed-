const fs = require('fs');
const path = require('path');

const COOKIES_DIR = path.join(__dirname, '..', 'data', 'cookies');
const RESULTS_DIR = path.join(__dirname, '..', 'data', 'results');

// Ensure data directories exist
function ensureDirectories() {
    [COOKIES_DIR, RESULTS_DIR].forEach(dir => {
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
    });
}

// Save cookies to file
function saveCookies(name, cookies) {
    ensureDirectories();
    const filePath = path.join(COOKIES_DIR, `${name}.json`);
    fs.writeFileSync(filePath, JSON.stringify(cookies, null, 2));
}

// Load cookies from file
function loadCookies(name) {
    const filePath = path.join(COOKIES_DIR, `${name}.json`);
    if (fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
    return null;
}

// Save results to file
function saveResults(taskName, results) {
    ensureDirectories();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filePath = path.join(RESULTS_DIR, `${taskName}_${timestamp}.json`);
    fs.writeFileSync(filePath, JSON.stringify(results, null, 2));
    return filePath;
}

// Delay helper
function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Retry with exponential backoff
async function retryWithBackoff(fn, maxRetries = 3, baseDelay = 1000) {
    for (let i = 0; i < maxRetries; i++) {
        try {
            return await fn();
        } catch (error) {
            if (i === maxRetries - 1) throw error;
            const waitTime = baseDelay * Math.pow(2, i);
            console.log(`Retry ${i + 1}/${maxRetries} after ${waitTime}ms: ${error.message}`);
            await delay(waitTime);
        }
    }
}

// Clean text (remove excessive whitespace, etc.)
function cleanText(text) {
    return text
        .replace(/\s+/g, ' ')
        .replace(/\n\s*\n/g, '\n\n')
        .trim();
}

// Truncate text to a maximum length
function truncateText(text, maxLength = 3000) {
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength) + '... [truncated]';
}

// Extract "sxmry = ..." from text
function extractSummary(text) {
    const match = text.match(/sxmry\s*=\s*([\s\S]*?)(?:$|(?=\n\n))/i);
    if (match) {
        return match[1].trim();
    }
    return null;
}

// Generate a unique task ID
function generateTaskId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2, 9);
}

module.exports = {
    ensureDirectories,
    saveCookies,
    loadCookies,
    saveResults,
    delay,
    retryWithBackoff,
    cleanText,
    truncateText,
    extractSummary,
    generateTaskId,
    COOKIES_DIR,
    RESULTS_DIR
};
