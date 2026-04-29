const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const Orchestrator = require('./src/orchestrator');
const { ensureDirectories } = require('./src/utils');

// Ensure data directories exist
ensureDirectories();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: '*' }
});

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

let orchestrator = null;

// Socket.IO connection handling
io.on('connection', (socket) => {
    console.log('🔌 Client connected:', socket.id);

    // Send saved session info AND full data if available
    const savedState = Orchestrator.getStateSummary();
    if (savedState) {
        socket.emit('saved_session', savedState);

        // Also send the full state data so UI can restore queries & summaries
        const fullState = Orchestrator.loadState();
        if (fullState) {
            socket.emit('restore_state', {
                queries: fullState.queries || [],
                summaries: (fullState.summaries || []).map(s => ({
                    query: s.query,
                    summary: s.summary
                })),
                lastPhase: fullState.lastCompletedPhase,
                status: fullState.status,
                isSelfImprove: fullState.isSelfImprove || false
            });
        }
    }

    socket.on('start_automation', async (data) => {
        const { userInput, resumeFromPhase, isSelfImprove } = data;
        const phase = resumeFromPhase || 0;

        if (phase === 0 && (!userInput || userInput.trim().length === 0)) {
            socket.emit('error', { message: 'Please provide a task description.' });
            return;
        }

        const taskInput = phase > 0 ? (Orchestrator.loadState()?.userInput || userInput) : userInput;

        console.log(`\n${'═'.repeat(60)}`);
        if (phase > 0) {
            console.log(`🔄 RESUMING FROM PHASE ${phase}`);
        } else if (isSelfImprove) {
            console.log(`🚀 AUTO-IMPROVEMENT MODE ENGAGED`);
        } else {
            console.log(`🚀 NEW AUTOMATION TASK`);
        }
        console.log(`📝 Input: ${taskInput.substring(0, 100)}...`);
        console.log(`${'═'.repeat(60)}\n`);

        try {
            // Create new orchestrator for this task
            if (orchestrator) {
                await orchestrator.cleanup();
            }
            orchestrator = new Orchestrator(io);

            // Initialize (launches browsers only if needed)
            await orchestrator.initialize(phase);

            // Run the automation pipeline (with resume support)
            const results = await orchestrator.run(taskInput, phase, isSelfImprove);

            console.log('\n✅ Automation completed successfully!');
        } catch (error) {
            console.error('❌ Automation error:', error.message);
            socket.emit('error', { message: error.message });
        }
    });

    socket.on('stop_automation', () => {
        if (orchestrator) {
            orchestrator.stop();
        }
    });

    socket.on('get_saved_session', () => {
        const savedState = Orchestrator.getStateSummary();
        socket.emit('saved_session', savedState);
    });

    socket.on('disconnect', () => {
        console.log('🔌 Client disconnected:', socket.id);
    });
});

// API endpoint for health check
app.get('/api/health', (req, res) => {
    res.json({
        status: 'ok',
        running: orchestrator?.isRunning || false,
        savedSession: Orchestrator.getStateSummary()
    });
});

// Start server
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`\n${'═'.repeat(60)}`);
    console.log(`🤖 AI Research Automation System`);
    console.log(`${'═'.repeat(60)}`);
    console.log(`🌐 Web UI: http://localhost:${PORT}`);
    console.log(`📡 WebSocket: ws://localhost:${PORT}`);

    const saved = Orchestrator.getStateSummary();
    if (saved) {
        console.log(`\n💾 Saved session found (Phase ${saved.lastPhase} complete)`);
        console.log(`   Task: ${saved.userInput?.substring(0, 60)}...`);
    }

    console.log(`${'═'.repeat(60)}\n`);
});
