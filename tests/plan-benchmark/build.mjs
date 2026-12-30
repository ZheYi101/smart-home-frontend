// 生成可离线打开的独立复测页。只构建二维组件，不加载住宅、账号或设备接口。
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'

const outputDir = resolve('coverage/plan-benchmark')
const result = await build({
  configFile: false,
  plugins: [vue()],
  resolve: { alias: { '@': resolve('src') } },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    lib: { entry: 'tests/plan-benchmark/main.mjs', formats: ['iife'], name: 'PlanBenchmark' },
    cssCodeSplit: false,
  },
})
const files = (Array.isArray(result) ? result : [result]).flatMap(entry => entry.output)
const js = files.find(f => f.type === 'chunk' && f.isEntry)
const css = files.filter(f => f.type === 'asset' && f.fileName.endsWith('.css')).map(f => f.source).join('\n')
if (!js || !css) throw new Error('未能生成复测页面')
const out = resolve(outputDir, 'index.html')
const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
  <title>二维户型画布 · 50 件家具复测</title>
  <style>${css}</style>
</head>
<body><div id="app"></div><script>${js.code.replace(/<\/script/gi, '<\\/script')}</script></body>
</html>`
await mkdir(outputDir, { recursive: true })
await writeFile(out, html)
console.log('用前台浏览器打开', out)
