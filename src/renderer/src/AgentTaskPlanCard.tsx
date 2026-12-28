import type { ReactElement } from 'react';
import { AGENT_EDIT_FOCUS_LABELS } from '../../shared/agentEditFocus';
import { MAX_PLANNED_INSTRUCTION_LENGTH, PLANNED_FOCUS_ORDER, type AgentPlanRun, type AgentPlanStep, type PlannedFocus } from '../../shared/agentTaskPlan';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Textarea } from '../components/ui';
import { useI18n } from './i18n';

const STATUS_LABELS = { waiting: 'Waiting', running: 'Running', done: 'Saved', failed: 'Not finished' } as const;

type AgentTaskPlanCardProps = {
  readonly plan: AgentPlanRun;
  readonly disabled: boolean;
  /** Steps save edits, so they cannot run under Plan only. */
  readonly planOnly?: boolean;
  readonly onEdit: (steps: readonly AgentPlanStep[]) => void;
  readonly onRun: (fromId?: string) => void;
  readonly onDismiss: () => void;
  readonly onOpen?: ((projectId: string) => void) | undefined;
};

export function AgentTaskPlanCard({ plan, disabled, planOnly = false, onEdit, onRun, onDismiss, onOpen }: AgentTaskPlanCardProps): ReactElement {
  const { t } = useI18n();
  const { steps, running } = plan;
  const locked = running || disabled;
  const finished = steps.filter(step => step.status === 'done').length;
  const complete = finished === steps.length;
  const move = (index: number, by: -1 | 1): void => {
    const next = [...steps];
    [next[index], next[index + by]] = [next[index + by]!, next[index]!];
    onEdit(next);
  };
  const add = (focus: PlannedFocus): void => onEdit([...steps, { id: crypto.randomUUID(), focus, instruction: '', status: 'waiting' }]);

  const last = steps.at(-1);

  return (
    <div className="agent-plan-card">
    <details className="agent-plan" open={!complete} aria-label={t('Editing steps')}>
      <summary className="agent-plan__header">
        <strong>{t('Editing steps')}</strong>
        <span className="agent-plan__request" title={plan.request}>{plan.request}</span>
        <span role="status">{t('{done} of {count} saved', { done: finished, count: steps.length })}</span>
      </summary>
      <ol className="agent-plan__steps">
        {steps.map((step, index) => {
          const name = t(AGENT_EDIT_FOCUS_LABELS[step.focus].label);
          return (
            <li key={step.id} className="agent-plan__step" data-status={step.status}>
              <strong className="agent-plan__name">{index + 1}. {name}</strong>
              {running ? <p className="agent-plan__instruction">{step.instruction}</p> : <Textarea rows={1} className="agent-plan__instruction" value={step.instruction}
                maxLength={MAX_PLANNED_INSTRUCTION_LENGTH} disabled={locked} aria-label={t('Instruction for {step}', { step: name })}
                onChange={event => onEdit(steps.map(other => other.id === step.id ? { ...other, instruction: event.target.value } : other))} />}
              {(running || step.status !== 'waiting') && <span className="agent-plan__status">{t(STATUS_LABELS[step.status])}</span>}
              {!running && <span className="agent-plan__tools">
                <Button type="button" size="sm" variant="ghost" disabled={locked || index === 0} aria-label={t('Move {step} up', { step: name })} onClick={() => move(index, -1)}>↑</Button>
                <Button type="button" size="sm" variant="ghost" disabled={locked || index === steps.length - 1} aria-label={t('Move {step} down', { step: name })} onClick={() => move(index, 1)}>↓</Button>
                <Button type="button" size="sm" variant="ghost" disabled={locked} aria-label={t('Remove {step}', { step: name })} onClick={() => onEdit(steps.filter(other => other.id !== step.id))}>×</Button>
              </span>}
              {step.problem && <p className="agent-plan__problem">{t(step.problem)}</p>}
              {!running && (step.status === 'done' || step.status === 'failed') && <span className="agent-plan__again">
                {step.projectId && onOpen && <Button type="button" size="sm" variant="ghost" disabled={locked} onClick={() => onOpen(step.projectId!)}>{t('Open this version')}</Button>}
                <Button type="button" size="sm" variant="ghost" disabled={locked || planOnly || !step.instruction.trim()} onClick={() => onRun(step.id)}>{t('Run again from here')}</Button>
              </span>}
            </li>
          );
        })}
      </ol>
      {!running && <>
        {!complete && <p className="agent-plan__note">{t(planOnly ? 'Plan only is on, so the steps cannot run. Choose another permission below to run them.' : 'Each step saves a new version without asking again. Your current version is kept. Paid and external tools still ask.')}</p>}
        <div className="agent-plan__actions">
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="ghost" disabled={locked}>{t('Add step')}</Button></DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" sideOffset={6} className="agent-chat-permission-menu">
              {PLANNED_FOCUS_ORDER.map(focus => <DropdownMenuItem key={focus} onSelect={() => add(focus)}>{t(AGENT_EDIT_FOCUS_LABELS[focus].label)}</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button type="button" size="sm" variant="ghost" disabled={locked} onClick={onDismiss}>{t('Close the steps')}</Button>
          {!complete && <Button type="button" size="sm" variant="primary" disabled={locked || planOnly || steps.some(step => !step.instruction.trim())} onClick={() => onRun()}>
            {t(finished > 0 || steps.some(step => step.status === 'failed') ? 'Run the remaining steps' : 'Run steps')}
          </Button>}
        </div>
      </>}
    </details>
    {complete && last?.projectId && onOpen && <Button type="button" size="sm" variant="primary" disabled={locked} onClick={() => onOpen(last.projectId!)}>{t('Open the finished draft')}</Button>}
    </div>
  );
}
