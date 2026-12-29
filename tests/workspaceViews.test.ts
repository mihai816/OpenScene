// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement, useState, type ComponentType, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const i18nPath = '../src/renderer/src/i18n';
const { setLanguage } = await import(i18nPath) as { setLanguage: (language: 'ko' | 'en') => void };
// These assertions use the Korean labels; the app itself defaults to English.
setLanguage('ko');

type AnyProps = Record<string, unknown>;
type AnyComponent = ComponentType<AnyProps>;

interface WorkspaceExports {
  readonly formatTimecodeSec: (seconds: number) => string;
  readonly WorkspaceShell: AnyComponent;
  readonly NodeWorkflowImpactPanel: AnyComponent;
}

const WORKSPACE_CSS = readFileSync(resolve(process.cwd(), 'src/renderer/styles/workspace-shell.css'), 'utf8');

interface DomEl {
  tagName: string;
  textContent: string | null;
  className: string;
  disabled?: boolean;
  checked?: boolean;
  value?: string;
  getAttribute: (name: string) => string | null;
  querySelector: (selector: string) => DomEl | null;
  querySelectorAll: (selector: string) => ArrayLike<DomEl>;
  click: () => void;
  focus: () => void;
  dispatchEvent: (event: unknown) => boolean;
  remove: () => void;
  appendChild: (child: unknown) => unknown;
}

function getDocument(): {
  readonly body: DomEl;
  readonly activeElement: unknown;
  createElement: (tag: string) => DomEl;
  getElementById: (id: string) => DomEl | null;
  querySelector: (selector: string) => DomEl | null;
  querySelectorAll: (selector: string) => ArrayLike<DomEl>;
} {
  return (globalThis as unknown as { document: ReturnType<typeof getDocument> }).document;
}

function getWindow(): {
  KeyboardEvent: new (type: string, init?: Record<string, unknown>) => unknown;
  MouseEvent: new (type: string, init?: Record<string, unknown>) => unknown;
  Event: new (type: string, init?: Record<string, unknown>) => unknown;
} {
  return (globalThis as unknown as { window: ReturnType<typeof getWindow> }).window;
}

let WS: WorkspaceExports;
let activeRoots: Array<{ root: Root; container: DomEl }> = [];
let consoleErrors: unknown[][] = [];
let consoleWarnings: unknown[][] = [];
let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver === 'undefined') {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class ResizeObserver {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
  }
  const win = globalThis as unknown as {
    HTMLElement?: { prototype: Record<string, unknown> };
    PointerEvent?: unknown;
    MouseEvent: unknown;
  };
  if (win.PointerEvent === undefined) {
    win.PointerEvent = win.MouseEvent;
  }
  if (win.HTMLElement !== undefined) {
    if (win.HTMLElement.prototype.hasPointerCapture === undefined) {
      win.HTMLElement.prototype.hasPointerCapture = () => false;
    }
    if (win.HTMLElement.prototype.setPointerCapture === undefined) {
      win.HTMLElement.prototype.setPointerCapture = () => {};
    }
    if (win.HTMLElement.prototype.releasePointerCapture === undefined) {
      win.HTMLElement.prototype.releasePointerCapture = () => {};
    }
    if (win.HTMLElement.prototype.scrollIntoView === undefined) {
      win.HTMLElement.prototype.scrollIntoView = () => {};
    }
  }

  const relativeModule = '../src/renderer/components/workspace/index.ts';
  WS = (await import(relativeModule)) as unknown as WorkspaceExports;
});

beforeEach(() => {
  consoleErrors = [];
  consoleWarnings = [];
  errorSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    consoleErrors.push(args);
  });
  warnSpy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    consoleWarnings.push(args);
  });
});

afterEach(() => {
  for (const entry of activeRoots.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
  errorSpy.mockRestore();
  warnSpy.mockRestore();
  expect(consoleErrors).toEqual([]);
  expect(consoleWarnings).toEqual([]);
});

function mount(element: ReactElement): DomEl {
  const doc = getDocument();
  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  act(() => {
    root.render(element);
  });
  activeRoots.push({ root, container });
  return container;
}

function setReactInputValue(el: DomEl, nextValue: string): void {
  const win = getWindow();
  const proto = el.tagName === 'TEXTAREA'
    ? (globalThis as unknown as { HTMLTextAreaElement: { prototype: object } }).HTMLTextAreaElement.prototype
    : (globalThis as unknown as { HTMLInputElement: { prototype: object } }).HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  act(() => {
    descriptor?.set?.call(el, nextValue);
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
  });
}

function dispatchKey(target: DomEl, key: string, init: Record<string, unknown> = {}): void {
  const win = getWindow();
  act(() => {
    target.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  });
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('Phase 1A Workspace Stylesheet & Helpers', () => {
  it('reuses Phase 0 tokens with zero gradients, zero glow shadows, zero pill soup, without CUA Stop', () => {
    expect(WORKSPACE_CSS).not.toContain('--os-z-cua-stop');
    expect(WORKSPACE_CSS).not.toMatch(/gradient\(|box-shadow:|999px|9999px/i);
    expect(WS.formatTimecodeSec(0)).toBe('00:00');
    expect(WS.formatTimecodeSec(84)).toBe('01:24');
    expect(WS.formatTimecodeSec(3665)).toBe('01:01:05');
  });
});

describe('WorkspaceShell', () => {
  it('keeps live child identity and unsent drafts across all three tab changes', () => {
    function LiveEditor(): ReactElement {
      const [edits, setEdits] = useState(0);
      return createElement('button', { 'data-testid': 'live-editor', onClick: () => setEdits((n) => n + 1) }, String(edits));
    }
    function Harness(): ReactElement {
      const [mode, setMode] = useState('natural');
      return createElement(WS.WorkspaceShell, {
        mode, onModeChange: setMode, persistentContent: true,
        projects: [], activeProjectId: null, onSelectProject: vi.fn(), onNewVideo: vi.fn(), onStop: vi.fn(),
        safety: { sourcePreserved: true, dirty: true, pendingApprovalCount: 0, cuaStatus: 'idle' }
      }, createElement(LiveEditor));
    }
    const container = mount(createElement(Harness));
    const child = container.querySelector('[data-testid="live-editor"]')!;
    act(() => child.click());
    for (const mode of ['precision', 'node', 'natural']) {
      dispatchKey(container.querySelector(`[data-testid="mode-tab-${mode}"]`)!, 'Enter');
      expect(container.querySelector('[data-testid="live-editor"]')).toBe(child);
      expect(child.textContent).toBe('1');
      const panelId = container.querySelector(`[data-testid="mode-tab-${mode}"]`)!.getAttribute('aria-controls')!;
      expect(getDocument().getElementById(panelId)?.querySelector('[data-testid="live-editor"]')).toBe(child);
    }
    expect(container.textContent).toContain('저장되지 않은 변경 있음');
  });
  it('switches across 3 top-level tabs, supports intake mode, omits removed CUA controls, and opens Settings Sheet', async () => {
    const doc = getDocument();
    const onStop = vi.fn();
    const onSave = vi.fn();
    const onUndo = vi.fn();
    const onNewVideo = vi.fn();
    const onSelectProject = vi.fn();
    const onSelectCandidate = vi.fn();

    function ShellHarness(): ReactElement {
      const [mode, setMode] = useState<'natural' | 'precision' | 'node' | 'intake'>('intake');
      return createElement(
        WS.WorkspaceShell,
        {
          mode,
          onModeChange: setMode,
          projects: [
            { id: 'p1', name: '제품 론칭 키노트 편집본', updatedAtLabel: '방금', durationLabel: '12:40' },
            { id: 'p2', name: '인터뷰 원본', updatedAtLabel: '어제', durationLabel: '24:10' }
          ],
          activeProjectId: 'p1',
          onSelectProject,
          onNewVideo,
          candidates: [
            {
              id: 'c1',
              index: 1,
              title: '핵심 발표 오프닝',
              startSec: 18,
              endSec: 52,
              reason: '핵심 문제 제기 구간',
              caption: '오늘 공개할 기능은 자연어 편집입니다.',
              selected: true,
              fitMode: 'contain',
              scalePercent: 100,
              offsetXPercent: 0
            }
          ],
          activeCandidateId: 'c1',
          onSelectCandidate,
          safety: {
            sourcePreserved: true,
            dirty: true,
            pendingApprovalCount: 1,
            cuaStatus: 'acting',
            cuaLabel: '타임라인 트림 실행 중'
          },
          canUndo: true,
          onUndo,
          onSave,
          onStop,
          settingsDrawerContent: createElement('div', { 'data-testid': 'settings-drawer-body' }, 'Jev 연결 설정')
        },
        createElement('div', { 'data-testid': 'active-mode-readout' }, mode)
      );
    }

    const container = mount(createElement(ShellHarness));
    expect(container.querySelector('[data-testid="active-mode-readout"]')?.textContent).toBe('intake');

    // Every [role="tab"] aria-controls MUST resolve to a real DOM [role="tabpanel"] (even in intake mode)
    const verifyAriaControlsResolved = (): void => {
      const tabs = Array.from(container.querySelectorAll('[role="tab"]'));
      expect(tabs).toHaveLength(3);
      for (const tab of tabs) {
        const controlsId = tab.getAttribute('aria-controls');
        expect(controlsId).toBeTruthy();
        const panel = doc.getElementById(controlsId as string);
        expect(panel).not.toBeNull();
        expect(panel?.getAttribute('role')).toBe('tabpanel');
      }
    };
    verifyAriaControlsResolved();

    expect(container.querySelector('[data-testid="workspace-cua-stop-btn"]')).toBeNull();

    // Safety strip reflects source preserved, dirty state, pending approval, and CUA status
    const safetyText = container.querySelector('[data-testid="workspace-safety-strip"]')?.textContent ?? '';
    expect(safetyText).toContain('원본 파일 보존됨');
    expect(safetyText).toContain('저장되지 않은 변경 있음');
    expect(safetyText).toContain('승인 대기 1건');
    expect(safetyText).not.toContain('타임라인 트림 실행 중');

    // Top-level 3 tabs switch via mouse/keyboard
    const naturalTab = container.querySelector('[data-testid="mode-tab-natural"]') as DomEl;
    const precisionTab = container.querySelector('[data-testid="mode-tab-precision"]') as DomEl;
    const nodeTab = container.querySelector('[data-testid="mode-tab-node"]') as DomEl;
    const win = getWindow();

    act(() => {
      naturalTab.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      naturalTab.click();
    });
    expect(container.querySelector('[data-testid="active-mode-readout"]')?.textContent).toBe('natural');

    act(() => {
      naturalTab.focus();
    });
    dispatchKey(naturalTab, 'ArrowRight');
    await flush();
    expect(container.querySelector('[data-testid="active-mode-readout"]')?.textContent).toBe('precision');

    dispatchKey(precisionTab, 'ArrowRight');
    await flush();
    expect(container.querySelector('[data-testid="active-mode-readout"]')?.textContent).toBe('node');
    expect(nodeTab.getAttribute('data-state')).toBe('active');
    verifyAriaControlsResolved();

    // Sidebar triggers & Undo/Save
    act(() => (container.querySelector('[data-testid="workspace-undo-btn"]') as DomEl).click());
    act(() => (container.querySelector('[data-testid="workspace-save-btn"]') as DomEl).click());
    act(() => (container.querySelector('[data-testid="sidebar-new-video-btn"]') as DomEl).click());
    act(() => (container.querySelector('[data-testid="sidebar-project-p2"]') as DomEl).click());
    act(() => (container.querySelector('[data-testid="sidebar-candidate-c1"]') as DomEl).click());
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onNewVideo).toHaveBeenCalledTimes(1);
    expect(onSelectProject).toHaveBeenCalledWith('p2');
    expect(onSelectCandidate).toHaveBeenCalledWith('c1');

    // Settings Sheet opens cleanly with data-cua-protected="settings"
    act(() => (container.querySelector('[data-testid="sidebar-settings-btn"]') as DomEl).click());
    const sheet = doc.querySelector('[data-os-portal="sheet"][role="dialog"]');
    expect(sheet).not.toBeNull();
    expect(sheet?.getAttribute('data-cua-protected')).toBeNull();
    expect(doc.querySelector('[data-testid="settings-drawer-body"]')?.textContent).toContain('Jev 연결 설정');
  });
});

describe('WorkspaceShell menus', () => {
  it('blocks Cmd/Ctrl+S from leaking to window Save listener while WorkspaceShell header DropdownMenu is open', () => {
    const doc = getDocument();
    const globalWin = globalThis as unknown as {
      window: {
        addEventListener: (type: string, fn: (e: unknown) => void, opts?: boolean | { capture?: boolean }) => void;
        removeEventListener: (type: string, fn: (e: unknown) => void, opts?: boolean | { capture?: boolean }) => void;
      };
    };
    const leakedSaves: string[] = [];
    const captureEscapes: string[] = [];

    const onWindowSave = (event: unknown): void => {
      const kb = event as { key: string; metaKey?: boolean; ctrlKey?: boolean };
      if ((kb.metaKey || kb.ctrlKey) && kb.key.toLowerCase() === 's') {
        leakedSaves.push(kb.key);
      }
    };
    const onCaptureEscape = (event: unknown): void => {
      const kb = event as { key: string; preventDefault: () => void };
      if (kb.key === 'Escape') {
        captureEscapes.push('cua-stop');
        kb.preventDefault();
      }
    };

    mount(
      createElement(
        WS.WorkspaceShell,
        {
          mode: 'natural',
          onModeChange: vi.fn(),
          projects: [{ id: 'p1', name: '테스트 프로젝트', updatedAtLabel: '방금' }],
          activeProjectId: 'p1',
          onSelectProject: vi.fn(),
          onNewVideo: vi.fn(),
          safety: { sourcePreserved: true, dirty: false, pendingApprovalCount: 0, cuaStatus: 'idle' },
          onStop: vi.fn()
        },
        createElement('div', null, 'body')
      )
    );

    const win = getWindow();
    const trigger = doc.querySelector('[data-testid="workspace-project-menu-trigger"]') as DomEl;
    act(() => {
      trigger.dispatchEvent(new win.MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
      trigger.click();
    });

    const menu = doc.querySelector('[data-os-portal="dropdown-menu"][role="menu"]') as DomEl | null;
    expect(menu).not.toBeNull();

    globalWin.window.addEventListener('keydown', onWindowSave);
    globalWin.window.addEventListener('keydown', onCaptureEscape, { capture: true });
    try {
      dispatchKey(menu as DomEl, 's', { metaKey: true });
      dispatchKey(menu as DomEl, 's', { ctrlKey: true });
      expect(leakedSaves).toEqual([]);

      dispatchKey(menu as DomEl, 'Escape');
      expect(captureEscapes).toEqual(['cua-stop']);
    } finally {
      globalWin.window.removeEventListener('keydown', onWindowSave);
      globalWin.window.removeEventListener('keydown', onCaptureEscape, { capture: true });
    }
  });
});

describe('NodeWorkflowImpactPanel', () => {
  it('renders manual-edit impact preview with overwrite/preservable items, preserve-captions toggle, single-step Undo notice, and confirm/cancel actions', () => {
    const onTogglePreserve = vi.fn();
    const onConfirmApply = vi.fn();
    const onCancelApply = vi.fn();

    const container = mount(
      createElement(
        WS.NodeWorkflowImpactPanel,
        {
          workflowTitle: '9:16 하이라이트 + 자막 정규화',
          impactSummary: {
            workflowName: '9:16 하이라이트 + 자막 정규화',
            preserveManualCaptions: true,
            items: [
              { id: 'i1', targetLabel: '비디오 트랙 V1 구간 컷', category: 'overwrite', detail: '트리밍 블록 출력으로 교체됩니다.' },
              { id: 'i2', targetLabel: '수동 수정 자막 4개', category: 'preservable', detail: '체크 시 타임코드 기준으로 유지됩니다.' }
            ]
          },
          onTogglePreserveManualCaptions: onTogglePreserve,
          onConfirmApply,
          onCancelApply
        },
        createElement('div', { 'data-testid': 'embedded-canvas-placeholder' }, 'Canvas Host')
      )
    );

    expect(container.querySelector('[data-testid="embedded-canvas-placeholder"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="node-impact-item-i1"]')?.textContent).toContain('덮어씀');
    expect(container.querySelector('[data-testid="node-impact-item-i2"]')?.textContent).toContain('유지 가능');
    expect(container.querySelector('[data-testid="node-undo-guarantee"]')?.textContent).toContain('단일 실행 취소');

    const checkbox = container.querySelector('[data-testid="node-preserve-captions-checkbox"]') as DomEl;
    expect(checkbox.checked).toBe(true);
    act(() => checkbox.click());
    expect(onTogglePreserve).toHaveBeenCalledWith(false);

    act(() => (container.querySelector('[data-testid="node-impact-confirm-btn"]') as DomEl).click());
    act(() => (container.querySelector('[data-testid="node-impact-cancel-btn"]') as DomEl).click());
    expect(onConfirmApply).toHaveBeenCalledTimes(1);
    expect(onCancelApply).toHaveBeenCalledTimes(1);
  });
});
