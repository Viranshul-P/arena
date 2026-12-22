import api from '@arena/snake-royale/bots/api.d.ts?raw'
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import TypeScriptWorker from 'monaco-editor/language/typescript/ts.worker.js?worker'
import { useEffect, useRef } from 'react'

self.MonacoEnvironment = {
  getWorker: (_, label) => (label === 'javascript' ? new TypeScriptWorker() : new EditorWorker()),
}
const { javascriptDefaults, ScriptTarget } = monaco.typescript
// No "dom" library: fetch and document do not exist in the sandbox, so the editor should not suggest them.
javascriptDefaults.setCompilerOptions({ target: ScriptTarget.ES2020, lib: ['es2020'], allowJs: true, checkJs: true, allowNonTsExtensions: true })
javascriptDefaults.addExtraLib(api, 'arena.d.ts')
monaco.editor.defineTheme('arena', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: 'b3a6e6' },
    { token: 'keyword', foreground: 'ff9fae' },
    { token: 'string', foreground: 'ffd166' },
    { token: 'number', foreground: '7fe3b5' },
  ],
  colors: {
    'editor.background': '#1d1547',
    'editor.lineHighlightBackground': '#2a2060',
    'editorLineNumber.foreground': '#8476c4',
    'editorLineNumber.activeForeground': '#ffc229',
    'editorCursor.foreground': '#ffc229',
  },
})

export interface EditorProps {
  value: string
  onChange: (code: string) => void
}

export default function Editor({ value, onChange }: EditorProps) {
  const box = useRef<HTMLDivElement>(null)
  const editor = useRef<monaco.editor.IStandaloneCodeEditor>(null)
  const changed = useRef(onChange)
  const first = useRef(value)

  useEffect(() => {
    changed.current = onChange
  }, [onChange])

  useEffect(() => {
    const instance = monaco.editor.create(box.current!, {
      value: first.current,
      language: 'javascript',
      theme: 'arena',
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 15,
      lineHeight: 23,
      tabSize: 2,
      padding: { top: 16, bottom: 16 },
      scrollBeyondLastLine: false,
      ariaLabel: 'Your bot code',
    })
    editor.current = instance
    const listener = instance.onDidChangeModelContent(() => changed.current(instance.getValue()))
    return () => {
      listener.dispose()
      instance.getModel()?.dispose()
      instance.dispose()
    }
  }, [])

  // Only when the code was changed from outside, such as by "Start over". Undo still works.
  useEffect(() => {
    const instance = editor.current
    if (instance && instance.getValue() !== value) {
      instance.executeEdits('reset', [{ range: instance.getModel()!.getFullModelRange(), text: value }])
    }
  }, [value])

  return <div ref={box} className="monaco" />
}
