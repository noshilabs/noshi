// ni-desktop-ui — the code editor, loaded when first shown (CodeMirror is its own chunk).

import { lazy, Suspense } from 'react';
import type { CodeEditorProps } from './CodeEditor';
import { SkeletonLines } from './primitives';

const Lazy = lazy(() => import('./CodeEditor'));

export function CodeEditor(props: CodeEditorProps) {
  return (
    <Suspense fallback={<div className="editor editor__loading"><SkeletonLines lines={8} /></div>}>
      <Lazy {...props} />
    </Suspense>
  );
}

export type { EditorLanguage } from './CodeEditor';
