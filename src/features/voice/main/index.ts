import { join } from 'node:path';
import { broadcast, handleFromWorkspace, type AppContext } from '../../../main/appContext';
import { SPEECH_CHANNELS, SPEECH_SAVED_CHANNEL } from '../shared/speechGeneration';
import { SpeechGenerationService } from './speechGenerationService';
import { createSpeechGenerationTools } from './speechGenerationTools';

/** Spoken narration made with the user's own voice accounts. */
export function createVoice(app: AppContext) {
  const service = new SpeechGenerationService(join(app.userData, 'speech-previews'), app.projects, app.assets, app.credentials,
    (projectId, asset) => broadcast(SPEECH_SAVED_CHANNEL, { projectId, asset }));
  return {
    registerIpc(): void {
      for (const action of Object.keys(SPEECH_CHANNELS) as (keyof typeof SPEECH_CHANNELS)[]) {
        handleFromWorkspace(SPEECH_CHANNELS[action], 'Untrusted speech request.',
          payload => action === 'connections' ? service.connections() : service[action](payload));
      }
    },
    agentTools: () => createSpeechGenerationTools(service, app.projects),
    openPreview: (jobId: string) => service.openPreview(jobId),
    shutdown: () => service.shutdown()
  };
}
