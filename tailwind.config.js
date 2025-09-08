/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./public/**/*.{html,js,jsx}"],
  theme: {
    extend: {
      colors: {
        primary: '#282a36',
        secondary: '#44475a',
        accent: '#bd93f9',
        text: {
          light: '#f8f2f2',
          muted: '#6272a4'
        },
        border: '#6272a4',
        card: '#44475a',
        hover: '#6272a4',
        success: '#50fa7b',
        warning: '#f1fa8c',
        error: '#ff5555',
        cyan: '#8be9fd',
        pink: '#ff79c6',
        orange: '#ffb86c'
      },
      boxShadow: {
        dracula: '0 8px 32px rgba(0, 0, 0, 0.4)'
      },
      borderRadius: {
        dracula: '12px'
      },
      transitionTimingFunction: {
        dracula: 'cubic-bezier(0.4, 0, 0.2, 1)'
      },
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif']
      }
    }
  },
  plugins: []
}
