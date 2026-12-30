import { AGENT_FOCUS_CHOICES, AGENT_FOCUS_CHOICE_LABELS } from '../../shared/agentEditFocus';
import { useI18n } from './i18n';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactElement } from 'react';

import { contextPressure } from '../../shared/agentChatUsage';
import { useAgentChat, type AgentChatPermission } from './AgentChatContext';
import { AgentChatMessageView, AgentChatShortsReviewContext } from './AgentChatMessageView';
import { AgentChatQuestionCard } from './AgentChatQuestionCard';
import { AgentTaskPlanCard } from './AgentTaskPlanCard';
import { AgentWaiting } from './AgentWaiting';
import { ClipNotesBar, useClipNotes } from '../../features/clip-notes/renderer/clipNotes';
import { parseAgentChatChoices } from '../../shared/agentChatChoices';
import { AgentModelPicker } from './AgentModelPicker';
import { EXTERNAL_MCP_TOOL_NAMES, type AgentExtensionSummary } from '../../shared/agentExtensions';
import type { OpenVideoResult } from './VideoResultActions';
import type { AgentChatDisplayMessage } from '../../shared/agentChat';
import { REEL_TEMPLATES } from '../../features/reels/shared/reelTemplates';
import type { MediaAsset } from '../../shared/timelineTypes';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, Input, Textarea } from '../components/ui';
import { projectAssetReference, readDraggedAssetId, TIMELINE_MEDIA_DRAG_TYPE } from './editor/mediaAssetDrag';
import { AgentChatSlashMenu, matchSlashCommand, SLASH_MENU_ID, slashOptionId, type SlashItem, type SlashMatch } from './AgentChatSlashMenu';
import { chatDraftMessage, chatSkillLabel, readChatDraft, writeChatDraft } from './agentChatDraft';

const EDITING_COMMANDS = [
  { id: 'transcribe', description: 'Transcribe speech from an imported video.', prompt: 'Transcribe the speech in the imported video. ' },
  { id: 'inspect', description: 'Inspect the video and summarize what is visible.', prompt: 'Inspect the video and summarize what is visible. ' },
  { id: 'timeline', description: 'Summarize the current timeline.', prompt: 'Summarize the current timeline. ' },
  { id: 'export', description: 'Request an MP4 export of the current edit.', prompt: 'Export the current edit as an MP4. ' }
] as const;

const APPROVAL_LABELS: Readonly<Record<string, string>> = {
  createProjectEdit: 'Create child edit',
  createReel: 'Create reel draft',
  planTemplateReel: 'Plan the template reel',
  captionProjectEdit: 'Add spoken captions',
  watchProjectEdit: 'Watch the edit',
  removeProjectPauses: 'Cut the pauses',
  freezeProjectFrame: 'Freeze a frame',
  followProjectSubject: 'Follow the subject',
  findProjectBeats: 'Find the beat',
  mapProjectSource: 'Map the footage',
  measureProjectEdit: 'Measure the edit',
  readProjectTranscript: 'Read the transcript',
  createAutoClipShorts: 'AutoClip 쇼츠 만들기',
  transcribeProjectVideoRange: 'Transcribe media range',
  exportProjectVideo: 'Export video',
  exportSpeechSubtitles: 'Export SRT subtitles',
  saveProjectBrandStyle: 'Save default project brand style',
  renderHyperframesTitle: 'Render a HyperFrames motion title',
  generateGoogleFlowVideo: 'Generate a Google Flow video',
  generateGoogleFlowImage: 'Generate a Google Flow image (0 credits)',
  publishExportedVideo: 'Publish the video',
  findInstagramSounds: 'Look up Instagram songs',
  getPublishedVideoStats: 'Read video statistics',
  listMcpServerTools: 'Read MCP tool list',
  callMcpServerTool: 'Run MCP tool'
};

/** From the least the agent may do on its own to the most. `mark` is drawn inside the shield. */
const PERMISSIONS: readonly { readonly id: AgentChatPermission; readonly label: string; readonly description: string; readonly mark: string }[] = [
  { id: 'plan', label: 'Plan only', description: 'Shows you the edit first. Nothing changes until you press Apply proposal.', mark: 'M9 9h6m-6 4h4' },
  { id: 'ask', label: 'Ask for approval', description: 'Asks you before each change, export or transcription.', mark: 'M12 8v4m0 4h.01' },
  { id: 'auto-edit', label: 'Auto-approve edits', description: 'In this chat, edits the project without asking. Exports and other work still ask.', mark: 'm9 12 2 2 4-4' },
  { id: 'full-access', label: 'Full access', description: 'Edits, transcription and exports run without asking, in every chat. Paid and external tools still ask.', mark: 'm13 7-3 5h4l-3 5' }
];

const ACTIVITY_LABELS = {
  queued: 'Waiting to transcribe…',
  normalizing: 'Extracting audio…',
  transcribing: 'Transcribing audio…',
  saving: 'Saving the SRT file…',
  rendering: 'Rendering video…',
  'copying-media': 'Copying media…',
  'reviewing-subtitles': 'Reviewing subtitle text…',
  'analyzing-footage': 'Watching the footage…',
  planning: 'Choosing moments…'
} as const;

type AgentChatPanelProps = {
  readonly width?: number;
  readonly inline?: boolean;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly onDropAsset?: (assetId: string) => void;
  readonly projectAssets?: readonly Pick<MediaAsset, 'id' | 'displayName' | 'kind'>[];
  readonly onOpenVideoResult?: OpenVideoResult;
  readonly onOpenShortsReview?: ((sourceProjectId: string, jobId: string) => void) | undefined;
};

type AgentChatPanelStyle = CSSProperties & {
  readonly '--agent-chat-panel-width': string;
};

export function AgentChatPanel({ width = 360, inline = false, onOpenSettings, onOpenShortsReview, onOpenVideoResult, onDropAsset, projectAssets = [] }: AgentChatPanelProps): ReactElement {
  const { t } = useI18n();
  const {
    permission = 'ask',
    setPermission,
    editFocus = 'auto',
    focusAreas = [],
    setEditFocus,
    stepByStep = false,
    chooseStepByStep,
    plan = null,
    isPlanning = false,
    editPlanSteps,
    runPlan,
    dismissPlan,
    editDraft,
    hasUnsavedTimeline,
    applyEditDraft,
    activity,
    modelReady,
    localChatRuntime,
    localChatModel,
    selectedModel,
    setLocalChatRuntime,
    input,
    setInput,
    messages,
    pendingApproval,
    status,
    error,
    isBusy,
    reasoningEffort,
    setReasoningEffort,
    activeProject,
    contextUsage,
    sendMessage,
    queuedMessages = [],
    isCancelling,
    sendMessageNow,
    prioritizeQueuedMessage,
    removeQueuedMessage,
    respondToApproval,
    compactConversation,
    cancelConversation
  } = useAgentChat();

  // Naming what Auto picked shows at once when it read a request wrongly.
  const shownFocuses = AGENT_FOCUS_CHOICES.filter(focus => (focusAreas as readonly string[]).includes(focus));
  const focusLabel = stepByStep ? t('Step by step') : [t(AGENT_FOCUS_CHOICE_LABELS[editFocus].label), ...(shownFocuses.length ? [shownFocuses.map(focus => t(AGENT_FOCUS_CHOICE_LABELS[focus].label)).join(', ')] : [])].join(' · ');
  const permissionOption = PERMISSIONS.find(option => option.id === permission)!;
  const draft = useMemo(() => readChatDraft(input), [input]);
  const ideaFor = (name: string): string => t('Make a "{name}" reel from my clips.', { name: t(name) }), bestMoments = t('Make an engaging reel with the best moments from all my videos. You choose the moments and the order.'), feelGood = t('Make a feel-good reel from my videos. Follow the reel recipe.');
  /** An idea takes the place of another idea, but never of what somebody wrote. */
  const addIdea = (idea: string): void => {
    const written = draft.text.trim(), own = written && written !== bestMoments && written !== feelGood && !REEL_TEMPLATES.some(template => ideaFor(template.name) === written);
    setInput(writeChatDraft({ ...draft, text: own ? `${written}\n${idea}` : idea }));
  };
  const messageToSend = chatDraftMessage(draft);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const [slashMatch, setSlashMatch] = useState<SlashMatch | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [extensions, setExtensions] = useState<readonly AgentExtensionSummary[]>([]);
  const menuOpen = slashMatch !== null;
  const queueing = isBusy || isCancelling || pendingApproval !== null || plan?.running === true || queuedMessages.length > 0;
  const latestMessage = messages.at(-1);
  const questionIdentity = useRef({ message: latestMessage, serial: 0 });
  if (questionIdentity.current.message !== latestMessage) questionIdentity.current = { message: latestMessage, serial: questionIdentity.current.serial + 1 };
  const question = useMemo(() => latestMessage?.role === 'assistant' ? parseAgentChatChoices(latestMessage.text) : null, [latestMessage]);
  const [dismissedQuestion, setDismissedQuestion] = useState<AgentChatDisplayMessage | null>(null);
  const replyChoicesDisabled = queueing || !modelReady || status !== 'idle' || messageToSend.trim().length > 0;
  const replyScope = useRef({ latestMessage, disabled: replyChoicesDisabled });
  replyScope.current = { latestMessage, disabled: replyChoicesDisabled };
  const chooseReply = async (message: AgentChatDisplayMessage, text: string): Promise<void> => {
    if (replyScope.current.disabled || replyScope.current.latestMessage !== message) return;
    textareaRef.current?.focus();
    await sendMessage(text);
    setDismissedQuestion(message);
  };
  const canSend = modelReady && !isPlanning && messageToSend.trim().length > 0;
  const isMention = slashMatch?.trigger === '@';
  const commandMenuOpen = menuOpen && !isMention;
  const commands: SlashItem[] = commandMenuOpen ? [
    ...extensions.filter(entry => entry.kind === 'skill').map(entry => ({
      id: entry.id, group: t('Skills'),
      label: chatSkillLabel(entry.builtIn ? entry.id : entry.name),
      description: entry.description ? t(entry.description) : entry.name,
      prompt: t('Use the {name} skill.', { name: entry.name }) + ' '
    })),
    ...EDITING_COMMANDS.map(command => ({
      id: command.id, group: t('Editing features'), label: '/' + command.id,
      description: t(command.description), prompt: t(command.prompt.trim()) + ' '
    })),
    ...extensions.filter(entry => entry.kind === 'mcp').map(entry => ({
      id: entry.id, group: t('MCP servers'), label: '/' + entry.name.toLocaleLowerCase().replace(/\s+/g, '-'),
      description: entry.name, prompt: t('Use the {name} MCP server.', { name: entry.name }) + ' '
    }))
  ] : [];
  const assets: SlashItem[] = menuOpen && isMention ? projectAssets.map(asset => ({
    id: asset.id,
    group: t('Project files'),
    label: asset.displayName,
    description: t({ video: 'Video', audio: 'Audio', image: 'Image' }[asset.kind]),
    prompt: projectAssetReference(asset, t) + ' ',
    file: true
  })) : [];
  const query = slashMatch?.query.toLocaleLowerCase() ?? '';
  const menuItems = (isMention ? assets : commands)
    .filter(item => (item.label + ' ' + item.description).toLocaleLowerCase().includes(query));
  const selectedIndex = Math.min(activeIndex, Math.max(0, menuItems.length - 1));
  const selectedItem = menuItems[selectedIndex];

  useEffect(() => {
    if (!commandMenuOpen) return;
    let current = true;
    void window.videoTool?.agentExtensions?.({ kind: 'list' }).then(response => {
      if (current && response.ok) setExtensions(response.value);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [commandMenuOpen]);

  useEffect(() => {
    if (pendingCaret.current === null) return;
    textareaRef.current?.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  }, [input]);

  const updateSlash = (field: HTMLTextAreaElement): void => {
    const next = matchSlashCommand(field.value, field.selectionStart, field.selectionEnd);
    if (slashMatch?.trigger !== next?.trigger || slashMatch?.query !== next?.query) setActiveIndex(0);
    setSlashMatch(next);
  };
  const chooseSlashItem = (item: SlashItem): void => {
    if (!slashMatch) return;
    const prefix = draft.text.slice(0, slashMatch.start);
    const suffix = draft.text.slice(slashMatch.end);
    const text = prefix + ((prefix === '' || prefix.endsWith(' ')) && suffix.startsWith(' ') ? suffix.slice(1) : suffix);
    const id = (item.file ? 'file:' : 'command:') + item.id;
    const tag = { id, label: item.file ? '@' + item.label : item.label, prompt: item.prompt };
    pendingCaret.current = prefix.length;
    setInput(writeChatDraft({ text, tags: draft.tags.some(existing => existing.id === id) ? draft.tags : [...draft.tags, tag] }));
    setSlashMatch(null);
    textareaRef.current?.focus();
  };
  const [denialFeedback, setDenialFeedback] = useState('');
  const pressure = contextPressure(contextUsage);
  const clipNotes = useClipNotes(activeProject?.projectId ?? null);

  // Not on every edit of a step: that would move the text being typed.
  const planView = plan && `${plan.running}:${plan.steps.length}:${plan.running ? plan.steps.map(step => step.status).join() : ''}`;
  useEffect(() => {
    listEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, pendingApproval, status, activity?.stage, activity?.toolName, planView]);

  const submitMessage = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void sendMessage(messageToSend);
  };

  const panelStyle: AgentChatPanelStyle = { '--agent-chat-panel-width': `${width}px` };
  const shortsReviewScope = useMemo(
    () => ({ activeProjectId: activeProject?.projectId ?? null, familyProjectIds: activeProject?.familyProjectIds, onOpenShortsReview, onOpenVideoResult,
      navigationDisabled: isBusy || pendingApproval !== null }),
    [activeProject?.projectId, activeProject?.familyProjectIds, onOpenShortsReview, onOpenVideoResult, isBusy, pendingApproval]
  );
  const rows: ({ kind: 'message'; message: AgentChatDisplayMessage } | { kind: 'work'; messages: AgentChatDisplayMessage[] })[] = [];
  for (const message of messages) {
    if (message.role !== 'tool') {
      rows.push({ kind: 'message', message });
      continue;
    }
    const previous = rows.at(-1);
    if (previous?.kind === 'work') previous.messages.push(message);
    else rows.push({ kind: 'work', messages: [message] });
  }
  const toolRunning = isBusy && Boolean(activity);
  if (toolRunning && rows.at(-1)?.kind !== 'work') rows.push({ kind: 'work', messages: [] });

  return (
    <aside
      id="app-shell-agent-chat"
      className={`agent-chat-panel-shell${inline ? ' agent-chat-panel-shell--inline' : ''}`}
      aria-label="OpenScene agent chat"
      style={panelStyle}
    >
      <div className="agent-chat-panel">
        <div className="agent-chat-log" aria-live="polite">
          <div className="agent-chat-log__column">
            {rows.length === 0 && !isBusy && <section className="agent-chat-starters" aria-label={t('What do you want to make?')}>
              <strong>{t('What do you want to make?')}</strong>
              <p>{t('Pick an idea, or write your own below. You can change everything afterwards.')}</p>
              <div>
                <Button type="button" size="sm" variant="primary" title={t('It looks at all your videos and decides the rest. Add what you want to the message if you like.')} onClick={() => addIdea(bestMoments)}>{t('First draft from all my videos')}</Button>
                <Button type="button" size="sm" title={t('Follows the reel recipe: one true idea, a person first, a payoff and a kind ending. Add what the video is about if you like.')} onClick={() => addIdea(feelGood)}>{t('Feel-good reel')}</Button>
                {REEL_TEMPLATES.map(template => <Button key={template.id} type="button" size="sm" title={`${t(template.promise)} ${t('Best with')}: ${t(template.footage)}`}
                  onClick={() => addIdea(ideaFor(template.name))}>{t(template.name)}</Button>)}
              </div>
            </section>}
            <AgentChatShortsReviewContext.Provider value={shortsReviewScope}>
              {rows.map((row, index) => {
                if (row.kind === 'message') return <AgentChatMessageView key={row.message.id} message={row.message}
                  />;
                const running = toolRunning && index === rows.length - 1 ? activity : null;
                return (
                  <section className="agent-chat-work" key={row.messages[0]?.id ?? 'active-work'} aria-label={t('Work log')}>
                    <header className="agent-chat-work__heading">{t('Work log')}</header>
                    <ol className="agent-chat-work__list">
                      {row.messages.map(message => <li key={message.id}><AgentChatMessageView message={message} /></li>)}
                      {running && <li className="agent-chat-work__running">
                        <div className="agent-chat-activity__line">
                          <span role="status">{running.stage ? t(ACTIVITY_LABELS[running.stage])
                            : t('Running {tool}…', { tool: t(APPROVAL_LABELS[running.toolName] ?? running.toolName) })}</span>
                          {running.percent !== undefined && <span aria-hidden="true">{running.percent}%</span>}
                        </div>
                        {running.percent !== undefined && <progress max={100} value={running.percent} aria-label={t('Agent progress')} />}
                      </li>}
                    </ol>
                  </section>
                );
              })}
            </AgentChatShortsReviewContext.Provider>

            {editDraft && activeProject?.projectId === editDraft.projectId && !queueing && (
              <section className="agent-chat-approval" aria-label={t('Edit proposal')}>
                {hasUnsavedTimeline && <p>{t('This proposal uses the last saved timeline. Discard unsaved changes to apply it, or save and request a new proposal.')}</p>}
                <Button type="button" size="sm" disabled={hasUnsavedTimeline} onClick={() => { void applyEditDraft(t('Apply proposal')); }}>
                  {t('Apply proposal')}
                </Button>
              </section>
            )}

            {isBusy && !activity && !isPlanning && !isCancelling && messages.at(-1)?.role !== 'assistant' && <AgentWaiting key={messages.at(-1)?.id} model={localChatRuntime ? localChatModel?.label ?? '' : selectedModel?.id ? selectedModel.label : ''} local={!localChatRuntime && selectedModel?.providerId === 'local_ollama'} />}
            {isPlanning && <p className="agent-plan__planning" role="status">{t('Planning the steps…')}</p>}
            {plan && <AgentTaskPlanCard plan={plan} planOnly={permission === 'plan'} disabled={isBusy || isCancelling || pendingApproval !== null || !modelReady} onEdit={editPlanSteps} onRun={runPlan} onDismiss={dismissPlan}
              onOpen={onOpenVideoResult && (projectId => onOpenVideoResult(projectId, 'timeline'))} />}

            {pendingApproval && !isBusy && !isCancelling && !activity && (() => {
              const approvalGroupLabel =
                pendingApproval.approvalGroup === 'transcription'
                  ? 'Allow transcription'
                  : pendingApproval.approvalGroup === 'timeline-edit'
                    ? 'Allow timeline editing'
                    : undefined;
              return (
              <section key={pendingApproval.toolCallId} className="agent-chat-approval" aria-labelledby="agent-chat-approval-title" aria-busy={isBusy}>
                <header className="agent-chat-approval__header" role="status">
                  <span className="agent-chat-approval__icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 21s7-3.5 7-10V5l-7-2-7 2v6c0 6.5 7 10 7 10Z" /><path d="M12 8v4m0 4h.01" />
                    </svg>
                  </span>
                  <div>
                    <p className="agent-chat-approval__label">{t('Approval required')}</p>
                    <h3 id="agent-chat-approval-title">{t(APPROVAL_LABELS[pendingApproval.toolName] ?? pendingApproval.toolName)}</h3>
                  </div>
                </header>
                {pendingApproval.summary && <p className="agent-chat-approval__description agent-chat-approval__summary">{pendingApproval.summary}</p>}
                {(pendingApproval.toolName === 'transcribeProjectVideoRange' || pendingApproval.toolName === 'readProjectTranscript') && (
                  <p className="agent-chat-approval__description">{t('OpenScene will transcribe the selected audio or video range locally and send the timestamped text to the selected chat model.')}</p>
                )}
                {pendingApproval.toolName === 'publishExportedVideo' && (
                  <p className="agent-chat-approval__description">
                    {t(pendingApproval.args.platform === 'instagram' ? 'This publishes a public reel on your Instagram account right away.'
                      : pendingApproval.args.platform === 'tiktok' ? 'This sends a draft to your TikTok inbox. You post it from the app.'
                        : pendingApproval.args.privacy === 'private' ? 'This uploads a private video to your YouTube channel.' : 'This uploads a video that others can watch to your YouTube channel.')}
                    {' '}<strong>{String(pendingApproval.args.title ?? '')}</strong>
                    {typeof pendingApproval.args.song === 'object' && pendingApproval.args.song !== null && 'title' in pendingApproval.args.song
                      && <> · {t('Song: {title}', { title: String(pendingApproval.args.song.title) })}</>}
                  </p>
                )}
                {pendingApproval.toolName === 'getPublishedVideoStats' && (
                  <p className="agent-chat-approval__description">{t('OpenScene reads this video’s numbers from the platform and sends them to the selected chat model.')}</p>
                )}
                {pendingApproval.toolName === 'findInstagramSounds' && (
                  <p className="agent-chat-approval__description">{t('OpenScene asks Instagram for its songs with your connected account and sends their names to the selected chat model.')}</p>
                )}
                {pendingApproval.toolName === 'exportSpeechSubtitles' && (
                  <p className="agent-chat-approval__description">{t('OpenScene transcribes speech locally and sends the subtitle text to the selected model for proofreading before saving the SRT.')}</p>
                )}
                {pendingApproval.toolName === 'renderHyperframesTitle' && (
                  <p className="agent-chat-approval__description">{t('HyperFrames renders a local MP4 and saves it as an editable child video. First use may download the CLI and its browser runtime.')}</p>
                )}
                {pendingApproval.toolName === 'generateGoogleFlowVideo' && (
                  <p className="agent-chat-approval__description">{t(pendingApproval.args.model === 'veo-lite-lp'
                    ? 'The signed-in Google Flow session sends your prompt and any selected frames using Veo 3.1 Lite Lower Priority (0 credits on Ultra; other plans may spend Flow credits).'
                    : 'The signed-in Google Flow session sends your prompt and any selected frames via gflow-cli and may spend Flow credits.')}</p>
                )}
                {pendingApproval.toolName === 'generateGoogleFlowImage' && (
                  <p className="agent-chat-approval__description">{t('The signed-in Google Flow session generates a Nano Banana image via gflow-cli using 0 Flow credits (daily image quota).')}</p>
                )}
                {pendingApproval.toolName === 'createAutoClipShorts' && (
                  <p className="agent-chat-approval__description">{t(pendingApproval.args.visualCue
                    ? localChatRuntime === 'claude-code'
                      ? "AutoClip sends still pictures from the footage to Claude and picks the parts that fit your description. It ignores speech and music, adds child edits, and saves MP4s in the project folder."
                      : "AutoClip looks at the footage with the local model and picks the parts that fit your description. It ignores speech and music, adds child edits, and saves MP4s in the project folder."
                    : "AutoClip uses the current timeline and its audio. It sends transcribed text to the selected model, adds child edits, and saves MP4s in the project folder.")}</p>
                )}
                <details className="agent-chat-approval__details"><summary>{t("요청 상세 보기")}</summary>
                  <pre className="agent-chat-approval__args">{JSON.stringify(pendingApproval.args, null, 2)}</pre>
                </details>
                <details className="agent-chat-approval__details">
                  <summary>{t('Add feedback for denial')}</summary>
                  <label className="agent-chat-approval__feedback">
                  <span className="visually-hidden">{t("Why are you denying this action?")}</span>
                  <Input
                    type="text"
                    value={denialFeedback}
                    onChange={(event) => setDenialFeedback(event.target.value)}
                    placeholder={t("Optional — tell the agent what to do instead")}
                    disabled={isBusy}
                  />
                  </label>
                </details>
                {approvalGroupLabel && <p className="agent-chat-approval__description">{t('Allow similar actions in this conversation and project. Changing the project or model requires approval again. Exports and external or paid actions remain separate.')}</p>}
                <div className="agent-chat-approval__actions">
                  <Button
                    variant="default"
                    disabled={isBusy}
                    onClick={() => { const feedback = denialFeedback; setDenialFeedback(''); void respondToApproval('deny', feedback); }}
                  >{t("거절")}</Button>
                  {approvalGroupLabel && <Button variant="ghost" disabled={isBusy}
                    onClick={() => { setDenialFeedback(''); void respondToApproval('approve'); }}>{t('한 번 승인')}</Button>}
                  <Button
                    variant="primary"
                    disabled={isBusy}
                    onClick={() => { setDenialFeedback(''); void respondToApproval(approvalGroupLabel ? 'always' : 'approve'); }}
                  >{t(approvalGroupLabel ?? '한 번 승인')}</Button>
                </div>
              </section>
              );
            })()}

            {error && <div className="agent-chat-error" role="alert"><p>{t(error)}</p></div>}
            <div ref={listEndRef} />
          </div>
        </div>

        <ClipNotesBar {...clipNotes} />

        {pressure !== 'ok' && (
          <div className={`agent-chat-context-notice agent-chat-context-notice--${pressure}`} role="status">
            <span>
              {pressure === 'overflow'
                ? 'The conversation fills this model\u2019s context window. Compact it to keep going.'
                : 'This conversation is near the model\u2019s context window.'}
            </span>
            <Button variant="ghost" disabled={isBusy} onClick={() => void compactConversation()}>{t("Compact")}</Button>
          </div>
        )}

        {question && question.choices.length > 0 && latestMessage && (
          <>
            {dismissedQuestion === latestMessage && <div className="agent-chat-question-reopen"><Button size="sm" variant="ghost" onClick={() => setDismissedQuestion(null)}>{t('Show reply choices')}</Button></div>}
            <AgentChatQuestionCard hidden={dismissedQuestion === latestMessage} key={`${activeProject?.rootProjectId ?? activeProject?.projectId ?? ''}:${questionIdentity.current.serial}`}
                question={question.question ?? t('Choose how to continue')}
                choices={question.choices} disabled={replyChoicesDisabled}
                onChoose={reply => chooseReply(latestMessage, reply)}
                onDismiss={() => { setDismissedQuestion(latestMessage); textareaRef.current?.focus(); }} />
          </>
        )}

        <form className="agent-chat-panel__form" onSubmit={submitMessage}>
          {queuedMessages.length > 0 && <details className="agent-chat-queue" open>
            <summary>{t('Queued messages ({count})', { count: queuedMessages.length })}</summary>
            <ol>
              {queuedMessages.map(item => <li key={item.id}>
                <span title={item.text}>{item.text}</span>
                <Button type="button" size="sm" variant="ghost" disabled={isCancelling || !modelReady}
                  onClick={() => prioritizeQueuedMessage(item.id)}>{t('Send now')}</Button>
                <Button type="button" size="sm" variant="ghost" aria-label={t('Remove queued message')}
                  onClick={() => removeQueuedMessage(item.id)}>×</Button>
              </li>)}
            </ol>
          </details>}
          <div className="agent-chat-prompt-card" data-guide="composer" onDragOver={(event) => {
            if (onDropAsset && event.dataTransfer.types.includes(TIMELINE_MEDIA_DRAG_TYPE)) {
              event.preventDefault();
              event.dataTransfer.dropEffect = 'copy';
            }
          }} onDrop={(event) => {
            if (!onDropAsset) return;
            const assetId = readDraggedAssetId(event.dataTransfer);
            if (assetId !== undefined) {
              event.preventDefault();
              onDropAsset(assetId);
            }
          }}>
            {draft.tags.length > 0 && <div className="agent-chat-draft-tags" role="group" aria-label={t('Draft tags')}>
              {draft.tags.map(tag => (
                <Button key={tag.id} type="button" variant="ghost" size="sm" className="agent-chat-draft-tag"
                  aria-label={t('Remove tag {tag}', { tag: tag.label })} title={tag.label}
                  onClick={() => {
                    setInput(writeChatDraft({ ...draft, tags: draft.tags.filter(item => item.id !== tag.id) }));
                    textareaRef.current?.focus();
                  }}>
                  <span>{tag.label}</span><span aria-hidden="true">×</span>
                </Button>
              ))}
            </div>}
            <Textarea
              ref={textareaRef}
              id="edit-agent-prompt"
              className="agent-chat-prompt-card__textarea"
              value={draft.text}
              onChange={(event) => { setInput(writeChatDraft({ ...draft, text: event.target.value })); updateSlash(event.currentTarget); }}
              onSelect={event => updateSlash(event.currentTarget)}
              onFocus={event => updateSlash(event.currentTarget)}
              onBlur={() => setSlashMatch(null)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229 || event.key === 'Process') return;
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && queueing) {
                  event.preventDefault();
                  if (canSend && !isCancelling) sendMessageNow(messageToSend);
                  return;
                }
                if (menuOpen) {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setSlashMatch(null);
                    return;
                  }
                  if (menuItems.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                    event.preventDefault();
                    setActiveIndex((selectedIndex + (event.key === 'ArrowDown' ? 1 : -1) + menuItems.length) % menuItems.length);
                    return;
                  }
                  if (!event.shiftKey && selectedItem && (event.key === 'Enter' || event.key === 'Tab')) {
                    event.preventDefault();
                    chooseSlashItem(selectedItem);
                    return;
                  }
                  if (!event.shiftKey && event.key === 'Enter') {
                    event.preventDefault();
                    return;
                  }
                }
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  if (canSend) {
                    void sendMessage(messageToSend);
                  }
                }
              }}
              placeholder={queueing ? t('Write a follow-up…') : t("Tell OpenScene what to do…")}
              aria-label="Edit Agent prompt"
              aria-controls={menuOpen ? SLASH_MENU_ID : undefined}
              aria-activedescendant={selectedItem ? slashOptionId(selectedItem) : undefined}
            />
            {menuOpen && <AgentChatSlashMenu anchor={textareaRef} items={menuItems}
              activeIndex={selectedIndex} label={t(isMention ? 'Project files' : 'Chat commands')}
              emptyLabel={t(isMention ? (projectAssets.length === 0 ? 'No files in this project.' : 'No matching project files.') : 'No matching commands.')}
              onActive={setActiveIndex} onChoose={chooseSlashItem} />}
            <div className="agent-chat-prompt-card__toolbar">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="sm" className="agent-chat-permission-trigger" data-guide="approval" data-permission={permission}
                    aria-label={t('Agent permissions: {permission}', { permission: t(permissionOption.label) })}
                    title={t('Choose what the agent may do without asking you')}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 21s7-3.5 7-10V5l-7-2-7 2v6c0 6.5 7 10 7 10Z" /><path d={permissionOption.mark} />
                    </svg>
                    <span>{t(permissionOption.label)}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" sideOffset={6} className="agent-chat-permission-menu">
                  {queueing && <DropdownMenuLabel className="agent-chat-permission-note">{t('Applies from your next message')}</DropdownMenuLabel>}
                  {PERMISSIONS.map(option => (
                    <DropdownMenuItem key={option.id} className="agent-chat-permission-option" role="menuitemradio" aria-checked={permission === option.id}
                      onSelect={() => setPermission(option.id)}>
                      <span className="agent-chat-permission-option__check" aria-hidden="true">✓</span>
                      <span>{t(option.label)}<small>{t(option.description)}</small></span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="sm" className="agent-chat-permission-trigger agent-chat-focus-trigger" data-guide="focus"
                    data-scoped={(editFocus === 'everything' || editFocus === 'auto') && !stepByStep ? undefined : ''} disabled={queueing}
                    aria-label={t('Agent focus: {focus}', { focus: focusLabel })}
                    title={t('Choose what the agent may change')}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3" />
                    </svg>
                    <span>{focusLabel}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" sideOffset={6} className="agent-chat-permission-menu">
                  <DropdownMenuItem className="agent-chat-permission-option" role="menuitemradio" aria-checked={stepByStep} onSelect={chooseStepByStep}>
                    <span className="agent-chat-permission-option__check" aria-hidden="true">✓</span>
                    <span>{t('Step by step')}<small>{t('Splits a request into one step per focus. You check the steps before they run')}</small></span>
                  </DropdownMenuItem>
                  {AGENT_FOCUS_CHOICES.map(focus => (
                    <DropdownMenuItem key={focus} className="agent-chat-permission-option" role="menuitemradio" aria-checked={!stepByStep && editFocus === focus}
                      onSelect={() => setEditFocus(focus)}>
                      <span className="agent-chat-permission-option__check" aria-hidden="true">✓</span>
                      <span>{t(AGENT_FOCUS_CHOICE_LABELS[focus].label)}<small>{t(AGENT_FOCUS_CHOICE_LABELS[focus].description)}</small></span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <div className="agent-chat-prompt-card__meta" data-guide="model">
                <AgentModelPicker reasoningEffort={reasoningEffort} onReasoningEffortChange={setReasoningEffort} onOpenSettings={onOpenSettings}
                  localChatRuntime={localChatRuntime} localChatModel={localChatModel} onLocalChatRuntimeChange={setLocalChatRuntime} runtimeLocked={queueing} />
              </div>
              {queueing && canSend && !isCancelling && <Button type="button" size="sm" variant="ghost" onClick={() => sendMessageNow(messageToSend)}>{t('Send now')}</Button>}
              {(isBusy || pendingApproval !== null || isCancelling) && <Button type="button" size="sm" variant="destructive" disabled={isCancelling}
                onClick={() => { void cancelConversation(); }}>{t("요청 중지")}</Button>}
              <Button
                type="submit"
                size="icon"
                variant="primary"
                disabled={!canSend}
                aria-label={queueing ? t('Queue message') : 'Send Edit Agent prompt'}
                title={queueing ? t('Queue message') : undefined}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 18V6m-5 5 5-5 5 5" />
                </svg>
              </Button>
            </div>
          </div>
        </form>
      </div>
    </aside>
  );
}
