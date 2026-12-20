import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  // Vercel serves from root '/', while GitHub Pages serves from '/quran-search-v2/'
  base: process.env.VERCEL ? '/' : '/quran-search-v2/',
})