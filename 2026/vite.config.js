import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  // Only bundle assets explicitly referenced by the public sky.
  publicDir: false,
})
