import { useEffect, useState, type ReactElement } from 'react';
import type { SubjectTrackingMode } from '../../../shared/subjectTrackingMode';
import { Button } from '../ui';
import { PropertyRow } from './InspectorControls';
import type { TimelineEditorController } from './useTimelineEditor';

const CHOICES: Readonly<Record<SubjectTrackingMode, { readonly label: string; readonly help: string }>> = {
  off: { label: 'Off', help: '' },
  on: { label: 'On', help: 'The crop follows whoever you click, or ask the assistant to keep in view.' },
  auto: { label: 'Auto', help: 'The same, but the crop stays still for close-ups, people who hardly move, and subjects that are hard to follow.' }
};

/** The app-wide choice, and the button it brings. */
export function SubjectTrackingControls({ editor, ready }: { readonly editor: TimelineEditorController; readonly ready: boolean }): ReactElement {
  const [mode, setMode] = useState<SubjectTrackingMode | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void window.videoTool.getSubjectTracking().then(response => { if (active && response.ok) setMode(response.value); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const change = async (next: SubjectTrackingMode): Promise<void> => {
    setError('');
    if (next === 'off') editor.cancelSubjectPick();
    try {
      const response = await window.videoTool.setSubjectTracking(next);
      if (response.ok) setMode(response.value);
      else setError(response.error.message);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  return <>
    <PropertyRow label="Tracking"><select className="property-text-input" aria-label="Subject tracking" value={mode ?? 'off'} disabled={mode === null} onChange={event => void change(event.currentTarget.value as SubjectTrackingMode)}>
      {(['off', 'on', 'auto'] as const).map(choice => <option key={choice} value={choice}>{CHOICES[choice].label}</option>)}
    </select></PropertyRow>
    {mode !== null && mode !== 'off' && <>
      <Button className="inspector-action" disabled={!ready || editor.subjectPick !== null} title="Click a person or thing in the picture. A face works best" onClick={editor.pickSubject}>
        {editor.subjectPick?.status === 'following' ? 'Following…' : 'Follow subject'}
      </Button>
      <p className="inspector-help">{CHOICES[mode].help}</p>
    </>}
    {error && <p className="inspector-help" role="alert">{error}</p>}
  </>;
}
