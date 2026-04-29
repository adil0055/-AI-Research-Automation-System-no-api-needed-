const ChatGPTAutomation = require('./chatgpt');
const GoogleScraper = require('./google-scraper');
const AntigravityAutomation = require('./antigravity');
const { extractSummary, saveResults, delay, generateTaskId } = require('./utils');
const path = require('path');
const fs = require('fs');

const STATE_FILE = path.join(__dirname, '..', 'data', 'session_state.json');

class Orchestrator {
    constructor(io) {
        this.io = io;
        this.chatgpt = new ChatGPTAutomation(io);
        this.scraper = new GoogleScraper(io);
        this.antigravity = new AntigravityAutomation(io);
        this.isRunning = false;
        this.shouldStop = false;
        this.taskId = null;
        this.state = null;
    }

    emit(event, data) {
        if (this.io) {
            this.io.emit(event, data);
        }
    }

    // Save state to disk so we can resume later
    saveState() {
        try {
            fs.writeFileSync(STATE_FILE, JSON.stringify(this.state, null, 2));
            this.emit('log', { type: 'info', message: '💾 Progress saved! You can resume if interrupted.' });
        } catch (e) {
            this.emit('log', { type: 'warning', message: `⚠️ Could not save state: ${e.message}` });
        }
    }

    // Load previously saved state
    static loadState() {
        try {
            if (fs.existsSync(STATE_FILE)) {
                const data = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
                return data;
            }
        } catch (e) {
            // ignore
        }
        return null;
    }

    // Get a summary of what's been completed in a saved state
    static getStateSummary() {
        const state = Orchestrator.loadState();
        if (!state) return null;

        return {
            taskId: state.taskId,
            userInput: state.userInput,
            lastPhase: state.lastCompletedPhase,
            queriesCount: state.queries?.length || 0,
            googleResultsCount: state.googleResults?.length || 0,
            summariesCount: state.summaries?.length || 0,
            finalResultsCount: state.finalSummaries?.length || 0,
            startTime: state.startTime,
            lastSaveTime: state.lastSaveTime,
            isSelfImprove: state.isSelfImprove || false
        };
    }

    async initialize(resumePhase = 0) {
        this.emit('status', { phase: 'initializing', message: 'Starting automation engines...' });

        // Only launch browsers if we need them (Phases 1-3)
        if (resumePhase < 4) {
            // Initialize ChatGPT and Google in parallel
            await Promise.all([
                this.chatgpt.initialize(),
                this.scraper.initialize()
            ]);

            // Login to ChatGPT
            await this.chatgpt.login();
        } else {
            this.emit('log', { type: 'info', message: '⏭️ Skipping browser launch (only Antigravity phase needed)' });
        }

        this.emit('status', { phase: 'ready', message: 'All systems ready!' });
    }

    async run(userInput, resumeFromPhase = 0, isSelfImprove = false) {
        if (this.isRunning) {
            throw new Error('A task is already running');
        }

        this.isRunning = true;
        this.shouldStop = false;

        // If resuming, load previous state; otherwise create new state
        if (resumeFromPhase > 0) {
            this.state = Orchestrator.loadState();
            if (!this.state) {
                throw new Error('No saved session found to resume from.');
            }
            this.taskId = this.state.taskId;
            this.emit('log', { type: 'info', message: `🔄 Resuming from Phase ${resumeFromPhase}...` });

            // Re-emit previous results to the UI
            if (this.state.queries && this.state.queries.length > 0) {
                this.emit('queries', { queries: this.state.queries });
            }
            if (this.state.summaries) {
                this.state.summaries.forEach((s, i) => {
                    this.emit('summary', { index: i, query: s.query, summary: s.summary });
                });
            }
        } else {
            this.taskId = generateTaskId();
            this.state = {
                taskId: this.taskId,
                userInput,
                startTime: new Date().toISOString(),
                lastCompletedPhase: 0,
                queries: [],
                googleResults: [],
                summaries: [],
                finalSummaries: [],
                status: 'running',
                isSelfImprove: isSelfImprove
            };
        }

        // If resuming, ensure isSelfImprove carries over
        if (resumeFromPhase > 0) {
            isSelfImprove = this.state.isSelfImprove || false;
        }

        try {
            // ═══════════════════════════════════════════════════
            // PHASE 1: Break user input into search queries
            // ═══════════════════════════════════════════════════
            if (resumeFromPhase <= 1) {
                this.emit('status', {
                    phase: 'phase1',
                    message: 'Phase 1: Breaking down your request into search queries...',
                    progress: 5
                });

                const queries = await this.chatgpt.breakIntoSearchQueries(userInput);
                this.state.queries = queries;
                this.state.lastCompletedPhase = 1;
                this.state.lastSaveTime = new Date().toISOString();
                this.saveState();

                this.emit('queries', { queries });
                this.emit('log', {
                    type: 'success',
                    message: `✅ Phase 1 complete: ${queries.length} search queries generated.`
                });
            }

            // ═══════════════════════════════════════════════════
            // PHASE 2: Search Google and scrape for each query
            // ═══════════════════════════════════════════════════
            if (resumeFromPhase <= 2) {
                this.emit('status', {
                    phase: 'phase2',
                    message: 'Phase 2: Searching Google and scraping results...',
                    progress: 15
                });

                const queries = this.state.queries;
                // If we already have some Google results (partial), skip those
                const startIdx = resumeFromPhase === 2 ? (this.state.googleResults?.length || 0) : 0;
                if (startIdx === 0) this.state.googleResults = [];

                for (let i = startIdx; i < queries.length; i++) {
                    if (this.shouldStop) break;

                    const query = queries[i];
                    const progressPct = 15 + Math.floor((i / queries.length) * 30);

                    this.emit('status', {
                        phase: 'phase2',
                        message: `Phase 2: Searching query ${i + 1}/${queries.length}: "${query.substring(0, 50)}..."`,
                        progress: progressPct,
                        currentQuery: i + 1,
                        totalQueries: queries.length
                    });

                    try {
                        const searchResult = await this.scraper.searchAndScrape(query, 3);
                        this.state.googleResults.push(searchResult);
                    } catch (error) {
                        this.emit('log', {
                            type: 'warning',
                            message: `⚠️ Failed to search for: "${query}": ${error.message}`
                        });
                        this.state.googleResults.push({
                            query,
                            results: [],
                            formattedContent: 'No results found.'
                        });
                    }

                    // Save state after each query so we can resume
                    this.state.lastSaveTime = new Date().toISOString();
                    this.saveState();

                    // Small delay between searches to avoid rate limiting
                    if (i < queries.length - 1) {
                        await delay(2000);
                    }
                }

                this.state.lastCompletedPhase = 2;
                this.saveState();

                this.emit('log', {
                    type: 'success',
                    message: `✅ Phase 2 complete: Searched all ${this.state.queries.length} queries.`
                });
            }

            // ═══════════════════════════════════════════════════
            // PHASE 3: Summarize each result with ChatGPT
            // ═══════════════════════════════════════════════════
            if (resumeFromPhase <= 3) {
                this.emit('status', {
                    phase: 'phase3',
                    message: 'Phase 3: Summarizing results with ChatGPT...',
                    progress: 45
                });

                const googleResults = this.state.googleResults;
                const startIdx = resumeFromPhase === 3 ? (this.state.summaries?.length || 0) : 0;
                if (startIdx === 0) this.state.summaries = [];

                for (let i = startIdx; i < googleResults.length; i++) {
                    if (this.shouldStop) break;

                    const gResult = googleResults[i];
                    const progressPct = 45 + Math.floor((i / googleResults.length) * 25);

                    this.emit('status', {
                        phase: 'phase3',
                        message: `Phase 3: Summarizing result ${i + 1}/${googleResults.length}...`,
                        progress: progressPct,
                        currentSummary: i + 1,
                        totalSummaries: googleResults.length
                    });

                    try {
                        const summary = await this.chatgpt.summarizeResults(
                            gResult.query,
                            gResult.formattedContent
                        );
                        const extractedSummary = extractSummary(summary) || summary;
                        this.state.summaries.push({
                            query: gResult.query,
                            fullResponse: summary,
                            summary: extractedSummary
                        });

                        this.emit('summary', {
                            index: i,
                            query: gResult.query,
                            summary: extractedSummary
                        });
                    } catch (error) {
                        this.emit('log', {
                            type: 'warning',
                            message: `⚠️ Failed to summarize result ${i + 1}: ${error.message}`
                        });
                        this.state.summaries.push({
                            query: gResult.query,
                            fullResponse: error.message,
                            summary: 'Failed to summarize.'
                        });
                    }

                    // Save state after each summary
                    this.state.lastSaveTime = new Date().toISOString();
                    this.saveState();
                }

                this.state.lastCompletedPhase = 3;
                this.saveState();

                this.emit('log', {
                    type: 'success',
                    message: `✅ Phase 3 complete: All results summarized.`
                });
            }

            // ═══════════════════════════════════════════════════
            // PHASE 4: Send to Antigravity and validate
            // ═══════════════════════════════════════════════════
            if (resumeFromPhase <= 4) {
                this.emit('status', {
                    phase: 'phase4',
                    message: 'Phase 4: Setting up Antigravity workspace...',
                    progress: 70
                });

                // Initialize Antigravity: create folder, launch VS Code, open chat
                await this.antigravity.initialize(this.state.userInput, this.state.isSelfImprove);

                const summaries = this.state.summaries;
                const startIdx = resumeFromPhase === 4 ? (this.state.finalSummaries?.length || 0) : 0;
                if (startIdx === 0) this.state.finalSummaries = [];

                // Combine ALL research into a single comprehensive prompt
                // This is more effective than sending 8 separate prompts
                let combinedResearch = `I researched the following topic: "${this.state.userInput}"\n\nHere are the research findings:\n\n`;

                summaries.forEach((s, idx) => {
                    combinedResearch += `--- Research Finding ${idx + 1} ---\n`;
                    combinedResearch += `Topic: ${s.query}\n`;
                    combinedResearch += `Summary: ${s.summary}\n\n`;
                });

                combinedResearch += `\nBased on ALL the above research, please implement this project step by step. Start by creating the necessary files and code. Build a complete, working implementation.`;

                this.emit('status', {
                    phase: 'phase4',
                    message: 'Phase 4: Sending combined research to Antigravity...',
                    progress: 75
                });

                try {
                    this.emit('log', {
                        type: 'info',
                        message: '⚡ Sending comprehensive research prompt to Antigravity...'
                    });

                    await this.antigravity.sendPrompt(combinedResearch);

                    // Wait for Antigravity to process (2 minutes for comprehensive prompt)
                    await this.antigravity.waitForResponse(120000);

                    this.emit('antigravity_result', {
                        index: 0,
                        attempt: 1,
                        response: 'Comprehensive research sent to Antigravity for implementation.'
                    });

                    this.state.finalSummaries.push({
                        query: 'Combined research prompt',
                        summary: combinedResearch.substring(0, 500),
                        antigravityResult: 'Sent to Antigravity',
                        attempts: 1,
                        status: 'sent'
                    });

                    // Now send follow-up prompts for each individual research area
                    for (let i = startIdx; i < summaries.length; i++) {
                        if (this.shouldStop) break;

                        const sentenceData = summaries[i];
                        const progressPct = 75 + Math.floor((i / summaries.length) * 20);

                        this.emit('status', {
                            phase: 'phase4',
                            message: `Phase 4: Implementing step ${i + 1}/${summaries.length}...`,
                            progress: progressPct,
                            currentSentence: i + 1,
                            totalSentences: summaries.length
                        });

                        const followUpPrompt = `Now focus on implementing this specific aspect:\n\nTopic: ${sentenceData.query}\nDetails: ${sentenceData.summary}\n\nPlease implement this step, creating or modifying files as needed. Continue building on what you've already created.`;

                        try {
                            this.emit('log', {
                                type: 'info',
                                message: `⚡ Sending step ${i + 1}/${summaries.length} to Antigravity...`
                            });

                            // Wait between prompts to let Antigravity finish previous work
                            await delay(5000);
                            await this.antigravity.sendPrompt(followUpPrompt);

                            // Wait for this step to complete (90 seconds per step)
                            await this.antigravity.waitForResponse(90000);

                            this.emit('log', {
                                type: 'success',
                                message: `✅ Step ${i + 1} sent and processed!`
                            });

                            this.state.finalSummaries.push({
                                query: sentenceData.query,
                                summary: sentenceData.summary,
                                antigravityResult: 'Sent to Antigravity',
                                attempts: 1,
                                status: 'sent'
                            });
                        } catch (error) {
                            this.emit('log', {
                                type: 'error',
                                message: `❌ Error sending step ${i + 1}: ${error.message}`
                            });

                            this.state.finalSummaries.push({
                                query: sentenceData.query,
                                summary: sentenceData.summary,
                                antigravityResult: null,
                                attempts: 1,
                                status: 'failed',
                                error: error.message
                            });
                        }

                        // Save state after each step
                        this.state.lastSaveTime = new Date().toISOString();
                        this.saveState();
                    }
                } catch (error) {
                    this.emit('log', {
                        type: 'error',
                        message: `❌ Antigravity initialization failed: ${error.message}`
                    });
                }

                this.state.lastCompletedPhase = 4;
                this.saveState();
            }

            // ═══════════════════════════════════════════════════
            // PHASE 5: Finalize
            // ═══════════════════════════════════════════════════
            this.state.status = this.shouldStop ? 'stopped' : 'completed';
            this.state.endTime = new Date().toISOString();

            // Save final results
            const savedPath = saveResults('automation', this.state);

            this.emit('status', {
                phase: 'complete',
                message: `🎉 Automation complete! Results saved.`,
                progress: 100
            });

            this.emit('complete', {
                results: this.state,
                savedPath
            });

            return this.state;

        } catch (error) {
            this.state.status = 'error';
            this.state.error = error.message;
            this.state.endTime = new Date().toISOString();
            this.saveState(); // Save state even on error so we can resume!

            this.emit('status', {
                phase: 'error',
                message: `❌ Error: ${error.message}`,
                progress: -1
            });

            this.emit('error', { message: error.message });
            throw error;

        } finally {
            this.isRunning = false;
        }
    }

    stop() {
        this.shouldStop = true;
        this.emit('log', { type: 'warning', message: '⛔ Stopping automation... Progress saved for resume.' });
        if (this.state) {
            this.state.status = 'stopped';
            this.saveState();
        }
    }

    async cleanup() {
        await Promise.all([
            this.chatgpt.close(),
            this.scraper.close()
        ]);
    }
}

module.exports = Orchestrator;
