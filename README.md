# 🤖 AI Research Automation System (NeuroForge)

A powerful, automated research pipeline that integrates ChatGPT, web scraping, and data processing into a cohesive system. This tool is designed to take a high-level research prompt, autonomously gather relevant information from the web, and distill it into comprehensive, well-structured summaries—all without needing paid APIs.

## ✨ Key Features

* **Real-time Web UI**: Monitor the progress of your automated research tasks live through a responsive web interface powered by WebSockets.
* **Intelligent Web Automation**: Leverages Puppeteer and Stealth plugins to scrape data and interact with search engines securely and efficiently.
* **Resumable Sessions**: The orchestrator saves the state after every phase. If a task is interrupted, you can resume exactly where it left off.
* **Self-Improvement Mode**: Features an auto-improvement loop that refines search queries based on initial findings to dig deeper into the topic.
* **No Paid APIs Required**: Utilizes browser automation to interact directly with AI models and search engines, eliminating the need for expensive API keys.

## 🛠️ Technology Stack

* **Backend**: Node.js, Express.js
* **Real-time Communication**: Socket.io
* **Browser Automation**: Puppeteer, Puppeteer Extra (Stealth Plugin)
* **Data Extraction**: Cheerio, Mozilla Readability, JSDOM
* **Frontend**: Vanilla JS (Served via Express)

## 🚀 Getting Started

### Prerequisites

Ensure you have [Node.js](https://nodejs.org/) (v16 or higher) installed on your machine.

### Installation

1. Clone this repository:
   ```bash
   git clone https://github.com/adil0055/-AI-Research-Automation-System-no-api-needed-.git
   ```
2. Navigate into the project directory:
   ```bash
   cd automate
   ```
3. Install the dependencies:
   ```bash
   npm install
   ```

### Running the Application

Start the server using npm:

```bash
npm start
```

The server will start on port 3000 (or the port defined in your `.env` file). 
You can access the Web UI by navigating to `http://localhost:3000` in your browser.

## 📂 Project Structure

* `server.js`: The entry point of the application, configuring Express and Socket.IO.
* `src/orchestrator.js`: The core brain that manages the research phases and coordinates Puppeteer automation.
* `src/utils/`: Helper functions for file management and directory creation.
* `public/`: Contains the static files for the Web UI (HTML, CSS, JS).
* `data/`: Local storage for session states and research outputs (git-ignored).

## 👨‍💻 Author

**Adil** - [GitHub Profile](https://github.com/adil0055)
