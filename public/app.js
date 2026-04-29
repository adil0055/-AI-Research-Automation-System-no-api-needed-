// ═══════════════════════════════════════════════════
// AI Research Automation — Frontend Application
// ═══════════════════════════════════════════════════

class AutomationApp {
    constructor() {
        this.socket = io();
        this.isRunning = false;
        this.queryCount = 0;
        this.summaryCount = 0;

        this.initElements();
        this.initEvents();
        this.initSocket();
    }

    initElements() {
        // Input
        this.userInput = document.getElementById('userInput');
        this.charCount = document.getElementById('charCount');
        this.startBtn = document.getElementById('startBtn');
        this.clearBtn = document.getElementById('clearBtn');
        this.autoImproveBtn = document.getElementById('autoImproveBtn');

        // Status
        this.statusIndicator = document.getElementById('statusIndicator');
        this.statusText = document.getElementById('statusText');

        // Pipeline
        this.pipelineSection = document.getElementById('pipelineSection');
        this.stopBtn = document.getElementById('stopBtn');
        this.progressFill = document.getElementById('progressFill');
        this.progressPercent = document.getElementById('progressPercent');
        this.progressPhase = document.getElementById('progressPhase');

        // Phase cards
        this.phaseCards = {
            1: document.getElementById('phase1Card'),
            2: document.getElementById('phase2Card'),
            3: document.getElementById('phase3Card'),
            4: document.getElementById('phase4Card'),
        };

        // Results
        this.resultsGrid = document.getElementById('resultsGrid');
        this.queriesList = document.getElementById('queriesList');
        this.summariesList = document.getElementById('summariesList');
        this.queryCountBadge = document.getElementById('queryCount');
        this.summaryCountBadge = document.getElementById('summaryCount');

        // Log
        this.logSection = document.getElementById('logSection');
        this.logContainer = document.getElementById('logContainer');
        this.clearLogBtn = document.getElementById('clearLogBtn');
    }

    initEvents() {
        // Textarea char count
        this.userInput.addEventListener('input', () => {
            this.charCount.textContent = this.userInput.value.length;
        });

        // Start button
        this.startBtn.addEventListener('click', () => {
            this.startAutomation();
        });

        // Auto-Improve button (Self-hosting mode)
        if (this.autoImproveBtn) {
            this.autoImproveBtn.addEventListener('click', () => {
                const improvePrompt = "Build an advanced AI Research Automation System (version 2.0). It should have automated web scraping using Puppeteer with stealth plugins, a robust Socket.IO server for real-time frontend updates, and it must autonomously control an AI coding agent (like Antigravity or VS Code) using PowerShell scripts to write code. Improve upon standard implementations by adding self-healing error correction, metamorphic prompts that improve over time, and a sleek dark-mode UI with terminal-like logs. Implement it step-by-step as a complete Node.js project.";

                this.userInput.value = improvePrompt;
                this.charCount.textContent = improvePrompt.length;
                this.startAutomation(0, true);
            });
        }

        // Clear button
        this.clearBtn.addEventListener('click', () => {
            this.userInput.value = '';
            this.charCount.textContent = '0';
            this.userInput.focus();
        });

        // Stop button
        this.stopBtn.addEventListener('click', () => {
            this.socket.emit('stop_automation');
            this.stopBtn.disabled = true;
        });

        // Clear log
        this.clearLogBtn.addEventListener('click', () => {
            this.logContainer.innerHTML = '';
        });

        // Keyboard shortcut: Ctrl+Enter to start
        this.userInput.addEventListener('keydown', (e) => {
            if (e.ctrlKey && e.key === 'Enter') {
                this.startAutomation();
            }
        });
    }

    initSocket() {
        this.socket.on('connect', () => {
            console.log('Connected to server');
            this.addLog('info', 'Connected to automation server.');
        });

        this.socket.on('disconnect', () => {
            this.updateStatus('disconnected', 'Disconnected');
            this.addLog('error', 'Disconnected from server.');
        });

        this.socket.on('status', (data) => {
            this.handleStatus(data);
        });

        this.socket.on('log', (data) => {
            this.addLog(data.type, data.message);
        });

        this.socket.on('queries', (data) => {
            this.displayQueries(data.queries);
        });

        this.socket.on('summary', (data) => {
            this.addSummary(data);
        });

        this.socket.on('antigravity_result', (data) => {
            this.addLog('success', `⚡ Antigravity result for query ${data.index + 1} (attempt ${data.attempt})`);
        });

        this.socket.on('validation_failed', (data) => {
            this.addLog('warning', `🔄 Validation failed for query ${data.index + 1}, retrying...`);
        });

        this.socket.on('complete', (data) => {
            this.handleComplete(data);
        });

        this.socket.on('saved_session', (data) => {
            this.showResumeBanner(data);
        });

        this.socket.on('restore_state', (data) => {
            this.restoreFromState(data);
        });

        this.socket.on('error', (data) => {
            this.addLog('error', `❌ ${data.message}`);
            this.isRunning = false;
            this.startBtn.disabled = false;
            this.stopBtn.style.display = 'none';
            this.updateStatus('error', 'Error');
        });
    }

    startAutomation(resumeFromPhase = 0, isSelfImprove = false) {
        const input = this.userInput.value.trim();
        if (!input && resumeFromPhase === 0) {
            this.shakeElement(this.userInput);
            return;
        }

        this.isRunning = true;
        this.startBtn.disabled = true;

        // Hide resume banner
        const resumeBanner = document.getElementById('resumeBanner');
        if (resumeBanner) resumeBanner.style.display = 'none';

        // Show pipeline and log sections
        this.pipelineSection.style.display = 'block';
        this.logSection.style.display = 'block';
        this.resultsGrid.style.display = 'grid';
        this.stopBtn.style.display = 'flex';

        if (resumeFromPhase === 0) {
            // Fresh start: reset everything
            this.resetPhases();
            this.queriesList.innerHTML = '';
            this.summariesList.innerHTML = '';
            this.logContainer.innerHTML = '';
            this.queryCount = 0;
            this.summaryCount = 0;
            this.queryCountBadge.textContent = '0';
            this.summaryCountBadge.textContent = '0';
        } else {
            // Resume: mark earlier phases as completed
            for (let i = 1; i < resumeFromPhase; i++) {
                if (this.phaseCards[i]) {
                    this.phaseCards[i].classList.add('completed');
                    this.phaseCards[i].classList.remove('active');
                }
            }
        }

        // Update status
        this.updateStatus('running', resumeFromPhase > 0 ? `Resuming Phase ${resumeFromPhase}` : 'Running');

        // Scroll to pipeline
        this.pipelineSection.scrollIntoView({ behavior: 'smooth', block: 'start' });

        // Send to server
        this.socket.emit('start_automation', { userInput: input, resumeFromPhase, isSelfImprove });
        this.addLog('info', resumeFromPhase > 0 ? `🔄 Resuming from Phase ${resumeFromPhase}...` : '🚀 Automation started!');
    }

    handleStatus(data) {
        const { phase, message, progress } = data;

        // Update progress bar
        if (progress !== undefined && progress >= 0) {
            this.progressFill.style.width = `${progress}%`;
            this.progressPercent.textContent = `${progress}%`;
            this.progressFill.classList.add('active');
        }

        if (message) {
            this.progressPhase.textContent = message;
        }

        // Update phase cards
        const phaseMap = {
            'phase1': 1,
            'phase2': 2,
            'phase3': 3,
            'phase4': 4
        };

        const activePhase = phaseMap[phase];
        if (activePhase) {
            this.setActivePhase(activePhase);
        }

        // Update status indicator
        if (phase === 'waiting_login') {
            this.updateStatus('waiting', 'Waiting for login');
        } else if (phase === 'ready') {
            this.updateStatus('running', 'Ready');
        } else if (phase === 'complete') {
            this.updateStatus('ready', 'Complete');
            this.progressFill.classList.remove('active');
            this.completeAllPhases();
        } else if (phase === 'error') {
            this.updateStatus('error', 'Error');
            this.progressFill.classList.remove('active');
        }
    }

    handleComplete(data) {
        this.isRunning = false;
        this.startBtn.disabled = false;
        this.stopBtn.style.display = 'none';

        this.addLog('success', '🎉 Automation complete! All steps processed.');

        if (data.savedPath) {
            this.addLog('info', `📁 Results saved to: ${data.savedPath}`);
        }

        this.updateStatus('ready', 'Complete ✓');
    }

    updateStatus(state, text) {
        this.statusIndicator.className = `status-indicator ${state}`;
        this.statusText.textContent = text;
    }

    resetPhases() {
        Object.values(this.phaseCards).forEach(card => {
            card.classList.remove('active', 'completed');
        });
    }

    setActivePhase(phaseNum) {
        Object.entries(this.phaseCards).forEach(([num, card]) => {
            const n = parseInt(num);
            if (n < phaseNum) {
                card.classList.remove('active');
                card.classList.add('completed');
            } else if (n === phaseNum) {
                card.classList.add('active');
                card.classList.remove('completed');
            } else {
                card.classList.remove('active', 'completed');
            }
        });
    }

    completeAllPhases() {
        Object.values(this.phaseCards).forEach(card => {
            card.classList.remove('active');
            card.classList.add('completed');
        });
    }

    displayQueries(queries) {
        this.queriesList.innerHTML = '';
        this.queryCount = queries.length;
        this.queryCountBadge.textContent = queries.length;

        queries.forEach((query, index) => {
            const el = document.createElement('div');
            el.className = 'query-item';
            el.style.animationDelay = `${index * 0.08}s`;
            el.innerHTML = `
                <span class="query-number">${index + 1}</span>
                <span class="query-text">${this.escapeHtml(query)}</span>
            `;
            this.queriesList.appendChild(el);
        });
    }

    addSummary(data) {
        this.summaryCount++;
        this.summaryCountBadge.textContent = this.summaryCount;

        const el = document.createElement('div');
        el.className = 'summary-item';
        el.style.animationDelay = `0.1s`;
        el.innerHTML = `
            <div class="summary-query">${this.escapeHtml(data.query)}</div>
            <div class="summary-text">${this.escapeHtml(data.summary)}</div>
        `;
        this.summariesList.appendChild(el);

        // Auto-scroll
        this.summariesList.scrollTop = this.summariesList.scrollHeight;
    }

    addLog(type, message) {
        if (!this.logSection.style.display || this.logSection.style.display === 'none') {
            this.logSection.style.display = 'block';
        }

        const time = new Date().toLocaleTimeString('en-US', {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });

        const el = document.createElement('div');
        el.className = `log-entry ${type}`;
        el.innerHTML = `
            <span class="log-time">${time}</span>
            <span class="log-message">${this.escapeHtml(message)}</span>
        `;
        this.logContainer.appendChild(el);

        // Auto-scroll to bottom
        this.logContainer.scrollTop = this.logContainer.scrollHeight;

        // Limit log entries
        const entries = this.logContainer.querySelectorAll('.log-entry');
        if (entries.length > 200) {
            entries[0].remove();
        }
    }

    shakeElement(el) {
        el.style.animation = 'none';
        el.offsetHeight; // Trigger reflow
        el.style.animation = 'shake 0.5s ease';
        setTimeout(() => { el.style.animation = ''; }, 500);
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    restoreFromState(data) {
        if (!data) return;

        console.log('Restoring state:', data);

        // Show the pipeline and results sections
        this.pipelineSection.style.display = 'block';
        this.resultsGrid.style.display = 'grid';
        this.logSection.style.display = 'block';

        // Restore queries
        if (data.queries && data.queries.length > 0) {
            this.displayQueries(data.queries);
        }

        // Restore summaries
        if (data.summaries && data.summaries.length > 0) {
            this.summariesList.innerHTML = '';
            this.summaryCount = 0;
            data.summaries.forEach((s) => {
                this.addSummary({ query: s.query, summary: s.summary });
            });
        }

        // Mark completed phases
        const lastPhase = data.lastPhase || 0;
        for (let i = 1; i <= 4; i++) {
            if (this.phaseCards[i]) {
                if (i <= lastPhase) {
                    this.phaseCards[i].classList.add('completed');
                    this.phaseCards[i].classList.remove('active');
                } else {
                    this.phaseCards[i].classList.remove('completed', 'active');
                }
            }
        }

        // Set progress bar
        const progressMap = { 0: 0, 1: 20, 2: 45, 3: 70, 4: 100 };
        const pct = progressMap[lastPhase] || 0;
        this.progressFill.style.width = `${pct}%`;
        this.progressPercent.textContent = `${pct}%`;

        // Update status
        if (data.status === 'completed') {
            this.updateStatus('ready', 'Completed ✓');
            this.progressPhase.textContent = 'Automation complete. Use resume to retry a phase.';
        } else if (data.status === 'error' || data.status === 'stopped') {
            this.updateStatus('waiting', 'Stopped — Resume available');
            this.progressPhase.textContent = `Stopped at Phase ${lastPhase + 1}. Use resume to continue.`;
        }

        this.addLog('info', `📂 Restored saved session — ${data.queries?.length || 0} queries, ${data.summaries?.length || 0} summaries (Phase ${lastPhase} done)`);
    }
    showResumeBanner(data) {
        if (!data) return;

        const banner = document.getElementById('resumeBanner');
        const desc = document.getElementById('resumeDescription');

        const phaseNames = {
            0: 'Not started',
            1: 'ChatGPT Query Breakdown',
            2: 'Google Search & Scraping',
            3: 'AI Summarization',
            4: 'Antigravity Implementation'
        };

        desc.textContent = `Phase ${data.lastPhase} (${phaseNames[data.lastPhase]}) completed — ${data.queriesCount} queries, ${data.summariesCount} summaries. Task: "${(data.userInput || '').substring(0, 60)}..."`;

        // Show buttons for phases after the last completed one
        const phase2Btn = document.getElementById('resumePhase2Btn');
        const phase3Btn = document.getElementById('resumePhase3Btn');
        const phase4Btn = document.getElementById('resumePhase4Btn');
        const phase4ImproveBtn = document.getElementById('resumeSelfImproveBtn');

        if (data.lastPhase >= 1) phase2Btn.style.display = 'inline-flex';
        if (data.lastPhase >= 2) phase3Btn.style.display = 'inline-flex';

        // If they had started an auto-improve session, show that resume button instead of the regular one
        if (data.lastPhase >= 3) {
            if (data.isSelfImprove) {
                phase4ImproveBtn.style.display = 'inline-flex';
            } else {
                phase4Btn.style.display = 'inline-flex';
            }
        }

        banner.style.display = 'block';
    }
}

// Global functions for resume buttons (called from HTML onclick)
function resumeFromPhase(phase, isSelfImprove = false) {
    if (window.app) {
        window.app.startAutomation(phase, isSelfImprove);
    }
}

function discardSession() {
    const banner = document.getElementById('resumeBanner');
    if (banner) banner.style.display = 'none';
}

// Add shake animation
const style = document.createElement('style');
style.textContent = `
    @keyframes shake {
        0%, 100% { transform: translateX(0); }
        10%, 30%, 50%, 70%, 90% { transform: translateX(-4px); }
        20%, 40%, 60%, 80% { transform: translateX(4px); }
    }
`;
document.head.appendChild(style);

// Initialize app when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    window.app = new AutomationApp();
});
