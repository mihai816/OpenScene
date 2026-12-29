import { useEffect, useState, type ReactElement } from 'react';
import { PUBLISH_PLATFORMS, REEL_VOLUME, type PublishAccount, type PublishPlatform, type PublishVideo } from '../shared/publishing';
import type { LocalExportJob } from '../../../shared/exportTypes';
import { Button, Input, Textarea } from '../../../renderer/components/ui';
import { useI18n } from '../../../renderer/src/i18n';
import { InstagramSongsDialog } from '../../music/renderer/InstagramSongsDialog';
import { useInstagramSong } from '../../music/renderer/instagramSongPreference';
import './publishing.css';

type Destination = 'file' | PublishPlatform;

export function ExportDelivery({ job, projectId, hasAudioTracks, name, onOpenAccounts, onBusyChange }: {
  readonly job: LocalExportJob | null;
  readonly projectId: string;
  /** Whether the rendered file carries sound from an audio track, such as music. */
  readonly hasAudioTracks: boolean;
  readonly name: string;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onOpenAccounts?: (() => void) | undefined;
}): ReactElement {
  const { t } = useI18n();
  const [accounts, setAccounts] = useState<readonly PublishAccount[]>([]);
  const [destination, setDestination] = useState<Destination>('file');
  const [title, setTitle] = useState(name.slice(0, 100));
  const [caption, setCaption] = useState('');
  const [privacy, setPrivacy] = useState<PublishVideo['privacy']>('private');
  const [audience, setAudience] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const { song, choose, setVolumes } = useInstagramSong(projectId);
  const [songsOpen, setSongsOpen] = useState(false);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  const account = accounts.find(item => item.platform === destination);
  const completed = job?.state.kind === 'completed';
  useEffect(() => {
    if (typeof window.videoTool.listPublishingAccounts !== 'function') return;
    let live = true;
    void window.videoTool.listPublishingAccounts().then(response => {
      if (!live) return;
      if (response.ok) setAccounts(response.value);
      else setStatus({ text: response.error.message, error: true });
    }).catch(() => { if (live) setStatus({ text: 'Could not load publishing accounts.', error: true }); });
    return () => { live = false; };
  }, []);
  useEffect(() => { setConfirmed(false); setStatus(null); }, [job?.id, destination, account?.id, title, caption, privacy, audience, song?.id, song?.songVolume, song?.videoVolume]);
  const deliver = async (): Promise<void> => {
    if (!job || !completed || busy || (destination !== 'file' && (!account || !confirmed)) ||
      (destination === 'youtube' && (!title.trim() || !audience))) return;
    setConfirmed(false);
    setBusy(true);
    onBusyChange(true);
    setStatus(null);
    try {
      if (destination === 'file') {
        const result = await window.videoTool.saveExportFile({ jobId: job.id, name: title || name });
        if (!result.ok) setStatus({ text: result.error.message, error: true });
        else if (result.value.saved) setStatus({ text: 'MP4 file saved.', error: false });
        return;
      }
      if (!account) return;
      const result = await window.videoTool.uploadExport({
        jobId: job.id, accountId: account.id, platform: destination, title: title.trim() || name.slice(0, 100) || 'OpenScene', caption, privacy, madeForKids: audience === 'kids',
        ...(destination === 'instagram' && song ? { song: { id: song.id, title: song.title, songVolume: song.songVolume, videoVolume: song.videoVolume } } : {})
      });
      if (!result.ok) {
        setStatus({ text: result.error.message, error: true });
        return;
      }
      const message = result.value.kind === 'draft' ? 'Sent to TikTok. Open your TikTok inbox to finish posting.'
        : result.value.kind === 'published' ? 'Reel published on Instagram.' : 'Upload accepted by YouTube. Check processing in YouTube Studio.';
      setStatus({ text: t(message), error: false });
    } catch {
      setStatus({ text: 'Delivery could not be confirmed. Check the destination before retrying.', error: true });
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  };
  const platform = PUBLISH_PLATFORMS.find(item => item.id === destination);
  return <fieldset className="export-panel__captions export-delivery" disabled={busy}>
    <legend>{t('Delivery destination')}</legend>
    <label>{t('Destination')}<select className="os-ui-input" value={destination} onChange={event => {
      const next = event.target.value as Destination;
      setDestination(next);
      if (next === 'instagram') setCaption(current => current.slice(0, 2200));
    }}>
      <option value="file">{t('MP4 file')}</option>
      {PUBLISH_PLATFORMS.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
    </select></label>
    {destination !== 'file' && <>
      {account ? <strong>{account.label}</strong> : <Button size="sm" onClick={onOpenAccounts} disabled={!onOpenAccounts}>{t('Connect in Publishing Accounts')}</Button>}
      {destination !== 'tiktok' && <label>{t('Caption')}<Textarea maxLength={destination === 'instagram' ? 2200 : 5000}
        value={caption} onChange={event => setCaption(event.target.value)} /></label>}
      {destination === 'instagram' && account && <div className="export-delivery__song">
        <span>{t('Song')}</span>
        <strong>{song ? [song.title, song.by].filter(Boolean).join(' · ') : t('None')}</strong>
        <div className="export-delivery__song-actions">
          <Button size="sm" onClick={() => setSongsOpen(true)}>{t(song ? 'Change song' : 'Choose a song')}</Button>
          {song && <Button size="sm" onClick={() => choose(null)}>{t('Remove song')}</Button>}
        </div>
        {song && <>
          <label>{t('Song volume: {value}%', { value: song.songVolume })}<input type="range" min={REEL_VOLUME.min} max={REEL_VOLUME.max} value={song.songVolume}
            onChange={event => setVolumes({ songVolume: Number(event.target.value) })} /></label>
          <label>{t('Video volume: {value}%', { value: song.videoVolume })}<input type="range" min={REEL_VOLUME.min} max={REEL_VOLUME.max} value={song.videoVolume}
            onChange={event => setVolumes({ videoVolume: Number(event.target.value) })} /></label>
          {completed && hasAudioTracks && <p role="status">{t('This MP4 already contains sound from an audio track, so both will be heard. To avoid that, clear it under Sound in this export and export again.')}</p>}
          <p>{t('Instagram adds the song when it publishes. The start of the song cannot be chosen here, so it may differ from the preview.')}</p>
        </>}
        {songsOpen && <InstagramSongsDialog open onOpenChange={setSongsOpen} chosen={song} onChoose={choose} />}
      </div>}
      {destination === 'youtube' && <>
        <label>{t('Video title')}<Input maxLength={100} value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label>{t('Visibility')}<select className="os-ui-input" value={privacy} onChange={event => setPrivacy(event.target.value as PublishVideo['privacy'])}>
          <option value="private">{t('Private')}</option><option value="unlisted">{t('Unlisted')}</option><option value="public">{t('Public')}</option>
        </select></label>
        <label>{t('Audience')}<select className="os-ui-input" value={audience} onChange={event => setAudience(event.target.value)}>
          <option value="">{t('Choose an audience')}</option><option value="kids">{t('Made for kids')}</option><option value="general">{t('General audience')}</option>
        </select></label>
      </>}
      {destination === 'tiktok' && <p>{t('TikTok sends the video to your inbox. Add captions and publish in TikTok.')}</p>}
      <label className="export-delivery__confirm"><input type="checkbox" checked={confirmed} disabled={!completed || !account}
        onChange={event => setConfirmed(event.target.checked)} />
        {t(destination === 'instagram' ? 'Publish this rendered video as a Reel to the selected account.'
          : 'Send this rendered video to the selected account.')}
      </label>
    </>}
    <Button size="sm" variant="primary" aria-busy={busy} onClick={() => void deliver()} disabled={!completed || busy || (destination === 'instagram' && caption.length > 2200) ||
      (destination !== 'file' && (!account || !confirmed)) || (destination === 'youtube' && (!title.trim() || !audience))}>
      {t(busy ? 'Delivering video' : destination === 'file' ? 'Save MP4 as…' : destination === 'instagram' ? 'Publish Reel' : 'Upload video')}
    </Button>
    {!completed && <small>{t('Render the video to enable delivery.')}</small>}
    {status && <p role={status.error ? 'alert' : 'status'}>{t(status.text)}</p>}
    {busy && platform && <p role="status">{t('Delivering video')} ? {platform.label}</p>}
  </fieldset>;
}
