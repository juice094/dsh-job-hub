import React from 'react'

// Zero-dangerouslySetInnerHTML Markdown renderer (React escapes all text nodes; links restricted to http/https).

function renderInline(text) {
  const s = String(text ?? '')
  const re = /(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|`[^`]+`|\*\*[^*]+\*\*|https?:\/\/[^\s)]+)/g
  const out = []
  let last = 0
  let m
  let k = 0
  while ((m = re.exec(s)) !== null) {
    if (m.index > last) out.push(s.slice(last, m.index))
    const tok = m[0]
    if (tok.startsWith('[')) {
      const mm = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/)
      if (mm) out.push(<a key={k++} className="jhub-link" href={mm[2]} target="_blank" rel="noopener noreferrer">{mm[1]}</a>)
      else out.push(tok)
    } else if (tok.startsWith('`')) {
      out.push(<code key={k++} className="jhub-inlineCode">{tok.slice(1, -1)}</code>)
    } else if (tok.startsWith('**')) {
      out.push(<strong key={k++}>{tok.slice(2, -2)}</strong>)
    } else {
      out.push(<a key={k++} className="jhub-link" href={tok} target="_blank" rel="noopener noreferrer">{tok}</a>)
    }
    last = re.lastIndex
  }
  if (last < s.length) out.push(s.slice(last))
  return out
}

function parseCells(line) {
  return String(line).trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
}

function isSpecialStart(lines, i) {
  const l = lines[i] || ''
  const t = l.trim()
  if (!t) return true
  if (t.startsWith('<!--') || t.startsWith('```') || t.startsWith('>')) return true
  if (/^#{1,5}\s+/.test(t) || /^(-{3,}|\*{3,})$/.test(t)) return true
  if (/^[-*]\s+/.test(t) || /^\d+\.\s+/.test(t)) return true
  if (t.startsWith('|') && lines[i + 1] && /^\|?\s*:?-{3,}/.test(lines[i + 1].trim())) return true
  return false
}

export function MarkdownView({ text }) {
  const src = String(text || '').replace(/\r\n?/g, '\n')
  const lines = src.split('\n')
  const blocks = []
  let i = 0
  let k = 0

  // Frontmatter metadata strip
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1)
    if (end > 0 && end < 30) {
      const metaItems = []
      for (let j = 1; j < end; j++) {
        const m = lines[j].match(/^([\w-]+)\s*:\s*(.*)$/)
        if (m) metaItems.push(<span key={m[1]} className="jhub-badge"><span className="jhub-muted">{m[1]}</span> {m[2].replace(/^["']|["']$/g, '').slice(0, 60)}</span>)
      }
      blocks.push(<div key={k++} className="jhub-fmStrip">{metaItems}</div>)
      i = end + 1
    }
  }

  while (i < lines.length) {
    const raw = lines[i]
    const t = raw.trim()
    if (!t) { i += 1; continue }
    if (t.startsWith('<!--')) {
      while (i < lines.length && !lines[i].includes('-->')) i += 1
      i += 1
      continue
    }
    if (t.startsWith('```')) {
      const code = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) { code.push(lines[i]); i += 1 }
      i += 1
      blocks.push(<pre key={k++} className="jhub-mdPre"><code>{code.join('\n')}</code></pre>)
      continue
    }
    const hm = t.match(/^(#{1,5})\s+(.*)$/)
    if (hm) {
      const Tag = `h${Math.min(5, hm[1].length + 1)}`
      const cls = hm[1].length === 1 ? 'jhub-mdH1' : hm[1].length === 2 ? 'jhub-mdH2' : 'jhub-mdH3'
      blocks.push(<Tag key={k++} className={cls}>{renderInline(hm[2])}</Tag>)
      i += 1
      continue
    }
    if (/^(-{3,}|\*{3,})$/.test(t)) { blocks.push(<hr key={k++} className="jhub-mdHr" />); i += 1; continue }
    if (t.startsWith('|') && lines[i + 1] && /^\|?\s*:?-{3,}/.test(lines[i + 1].trim())) {
      const headers = parseCells(lines[i])
      const rows = []
      i += 2
      while (i < lines.length && lines[i].trim().startsWith('|')) { rows.push(parseCells(lines[i])); i += 1 }
      blocks.push(
        <div key={k++} className="jhub-scroll jhub-mdTableWrap">
          <table className="jhub-table">
            <thead><tr>{headers.map((h, idx) => <th key={idx}>{renderInline(h)}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci}>{renderInline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )
      continue
    }
    if (t.startsWith('>')) {
      const qs = []
      while (i < lines.length && lines[i].trim().startsWith('>')) { qs.push(lines[i].trim().replace(/^>\s?/, '')); i += 1 }
      blocks.push(<blockquote key={k++} className="jhub-mdQuote">{qs.map((q, qi) => <div key={qi}>{renderInline(q)}</div>)}</blockquote>)
      continue
    }
    if (/^[-*]\s+/.test(t)) {
      const items = []
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*[-*]\s+/, '')); i += 1 }
      blocks.push(<ul key={k++} className="jhub-mdList">{items.map((it, idx) => <li key={idx}>{renderInline(it)}</li>)}</ul>)
      continue
    }
    if (/^\d+\.\s+/.test(t)) {
      const items = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*\d+\.\s+/, '')); i += 1 }
      blocks.push(<ol key={k++} className="jhub-mdList">{items.map((it, idx) => <li key={idx}>{renderInline(it)}</li>)}</ol>)
      continue
    }
    const para = [raw]
    i += 1
    while (i < lines.length && !isSpecialStart(lines, i)) { para.push(lines[i]); i += 1 }
    blocks.push(
      <p key={k++} className="jhub-mdP">
        {para.map((line, idx) => <React.Fragment key={idx}>{idx > 0 && <br />}{renderInline(line)}</React.Fragment>)}
      </p>
    )
  }
  return <div className="jhub-md">{blocks}</div>
}

export function DiffView({ diff, emptyNote }) {
  if (!diff) return <div className="jhub-muted" style={{ padding: 16 }}>{emptyNote || '暂无文本 Diff'}</div>
  const lines = String(diff).split('\n')
  return (
    <pre className="jhub-diff">
      {lines.map((line, idx) => {
        const cls = line.startsWith('+') && !line.startsWith('+++') ? 'jhub-diff-add'
          : line.startsWith('-') && !line.startsWith('---') ? 'jhub-diff-del'
            : line.startsWith('@@') ? 'jhub-diff-hunk' : ''
        return <div key={idx} className={`jhub-diffLine ${cls}`}><span className="jhub-diffNo">{idx + 1}</span><span>{line || ' '}</span></div>
      })}
    </pre>
  )
}
