const App = () => (
  <div className="min-h-screen flex flex-col font-sans">
    <header className="bg-gradient-to-tr from-primary via-secondary/95 to-accent/10 border-b border-border sticky top-0 z-50 backdrop-blur-lg transition-all">
      <div className="border-b border-white/10 py-3">
        <div className="max-w-screen-xl mx-auto px-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="relative flex items-center justify-center w-14 h-14 rounded-full bg-gradient-to-tr from-accent to-pink shadow-[0_4px_16px_rgba(189,147,249,0.3)] animate-pulse">
              <i className="fas fa-microphone-alt text-text-light text-2xl"></i>
            </div>
            <h1 className="text-3xl font-extrabold bg-gradient-to-tr from-text-light to-accent bg-clip-text text-transparent m-0">Comedy Cellar</h1>
          </div>
          <div className="flex items-center">
            <a className="inline-flex items-center gap-2 bg-gradient-to-tr from-[#FFDD00] to-[#FFC107] text-black font-bold py-2 px-4 rounded-xl" href="https://buymeacoffee.com/mvicari" target="_blank" rel="noopener noreferrer">
              <span>☕</span>
              <span>Buy me a coffee</span>
            </a>
          </div>
        </div>
      </div>
    </header>
    <main className="flex-1 p-4" id="main-content">
      {/* Content will go here */}
    </main>
  </div>
);

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<App />);
