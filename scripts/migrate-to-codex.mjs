#!/usr/bin/env node
// Claude Code 구성(.claude/, CLAUDE.md)을 OpenAI Codex 구성(.codex/skills/, AGENTS.md)으로 변환한다.
//
// 사용법:
//   node scripts/migrate-to-codex.mjs            # 리포 안에 .codex/skills/ + AGENTS.md 생성
//   node scripts/migrate-to-codex.mjs --global   # 추가로 ~/.codex/skills/ 에도 스킬 복사
//
// 변환 규칙:
//   CLAUDE.md              -> AGENTS.md                  (Codex가 자동으로 읽는 프로젝트 지침)
//   .claude/commands/*.md  -> .codex/skills/<name>/SKILL.md
//   .claude/agents/*.md    -> .codex/skills/<name>/SKILL.md (model/tools 필드는 Codex 미지원이라 제거)
// 여러 번 실행해도 안전하다(기존 생성물을 덮어쓴다).

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const globalInstall = process.argv.includes('--global')
const created = []

function writeFileEnsured(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content, 'utf8')
  created.push(path.relative(root, filePath) || filePath)
}

// frontmatter(---)가 있으면 {meta, body}로 분리한다. 값은 단순 key: value만 지원.
function splitFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!match) return { meta: {}, body: text }
  const meta = {}
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^(\w[\w-]*):\s*(.*)$/)
    if (kv) meta[kv[1]] = kv[2].trim()
  }
  return { meta, body: text.slice(match[0].length) }
}

function yamlQuote(value) {
  return /[:#'"\[\]{}]/.test(value) ? JSON.stringify(value) : value
}

function skillFile(name, description, body) {
  const front = ['---', `name: ${yamlQuote(name)}`, `description: ${yamlQuote(description)}`, '---']
  return `${front.join('\n')}\n\n${body.trim()}\n`
}

// 1) CLAUDE.md -> AGENTS.md
const claudeMdPath = path.join(root, 'CLAUDE.md')
if (fs.existsSync(claudeMdPath)) {
  let content = fs.readFileSync(claudeMdPath, 'utf8')
  content = content
    .replace('# Tikke 프로젝트 Claude Code 컨텍스트', '# Tikke 프로젝트 에이전트 컨텍스트')
    .replace('이 Claude Code 구성의 목적은', '이 에이전트 구성의 목적은')
  const header = '<!-- generated from CLAUDE.md by scripts/migrate-to-codex.mjs — 수정은 CLAUDE.md에 하고 다시 실행하세요 -->\n\n'
  writeFileEnsured(path.join(root, 'AGENTS.md'), header + content)
}

const skillsDir = path.join(root, '.codex', 'skills')
const skills = []

// 2) .claude/commands/*.md -> 스킬 (첫 줄을 description으로 사용)
const commandsDir = path.join(root, '.claude', 'commands')
if (fs.existsSync(commandsDir)) {
  for (const file of fs.readdirSync(commandsDir).filter((f) => f.endsWith('.md'))) {
    const name = path.basename(file, '.md')
    const { meta, body } = splitFrontmatter(fs.readFileSync(path.join(commandsDir, file), 'utf8'))
    const firstLine = body.split(/\r?\n/).find((l) => l.trim()) ?? name
    const description = meta.description || firstLine.replace(/^#+\s*/, '').trim()
    const converted = body.replace(/\$ARGUMENTS/g, '(스킬 호출 시 함께 전달된 사용자 요청)')
    skills.push({ name, content: skillFile(name, description, converted) })
  }
}

// 3) .claude/agents/*.md -> 스킬 (frontmatter의 description 유지, model/tools 제거)
const agentsDir = path.join(root, '.claude', 'agents')
if (fs.existsSync(agentsDir)) {
  for (const file of fs.readdirSync(agentsDir).filter((f) => f.endsWith('.md'))) {
    const name = path.basename(file, '.md')
    const { meta, body } = splitFrontmatter(fs.readFileSync(path.join(agentsDir, file), 'utf8'))
    if (skills.some((s) => s.name === name)) {
      console.warn(`skip: 스킬 이름 중복 ${name} (commands 쪽 정의를 우선)`)
      continue
    }
    skills.push({ name, content: skillFile(name, meta.description || name, body) })
  }
}

for (const { name, content } of skills) {
  writeFileEnsured(path.join(skillsDir, name, 'SKILL.md'), content)
}

// 4) --global: 개인용으로 ~/.codex/skills 에도 복사
if (globalInstall) {
  const home = path.join(os.homedir(), '.codex', 'skills')
  for (const { name, content } of skills) {
    const target = path.join(home, name, 'SKILL.md')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content, 'utf8')
    console.log('global:', target)
  }
}

console.log('생성된 파일:')
for (const f of created) console.log(' -', f)
console.log(`\n완료: 스킬 ${skills.length}개 변환. Codex에서 /skills 로 확인하거나 $이름 으로 호출하세요.`)
