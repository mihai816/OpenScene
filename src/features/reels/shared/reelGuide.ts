import type { ReelApproachId } from './reelApproaches';

/** What to film and what to set, by what is in the clips. Every entry can be set with one press. */
export type ReelGuide = {
  readonly id: string; readonly name: string;
  readonly film: readonly string[];
  /** A sentence to begin with. */
  readonly wish: string;
  /** Left out where Claude chooses better from the clips. */
  readonly approach?: ReelApproachId; readonly seconds?: number;
  readonly music: string; readonly avoid: string;
};

/** True for all of them, and first in what decides how good a reel gets. */
export const REEL_GUIDE_ALWAYS: readonly string[] = [
  'Hold the camera still, or follow one thing smoothly. A shaking picture is the most common reason for a weak reel.',
  'Keep filming two seconds before and three seconds after the moment. The reaction is often the best part.',
  'Film an ending: friends clap hands, somebody walks away, everyone laughs, a last wave to the camera.',
  'Ten to thirty clips of different things are better than many of the same.'
];

export const REEL_GUIDE: readonly ReelGuide[] = [
  { id: 'any', name: 'A bit of everything', film: ['One wide picture of each place, and people close enough to see their faces.', 'Somebody arriving, and somebody leaving.'],
    wish: 'An engaging reel with the best moments of these clips', music: 'Let Claude choose from your music folder.', avoid: 'Clips that are dark, blurred or only show the ground.' },
  { id: 'action', name: 'Action and vehicles', film: ['The whole attempt: the start, the landing and the faces afterwards.', 'The same thing once from far away and once from close by.', 'Water, mud, dust and jumps, with the camera held still.'],
    wish: 'An energetic reel of the best action, ending with how people react', music: 'A song with a hard, steady beat and a clear rise. Rock works very well.', avoid: 'Many clips from inside a shaking vehicle. One or two are enough.' },
  { id: 'talk', name: 'Friends and talk', film: ['Stay close when people joke with each other, and let them finish.', 'Film whoever is listening too: the laugh is often on the other face.', 'Turn off music that plays in the room, or move away from it. It cannot be taken out later.'],
    wish: 'Let people be heard: the funny and warm things they say to each other', approach: 'companion', seconds: 45, music: 'Something calm with few words. It goes nearly silent while people talk.', avoid: 'Music playing in the background. Those clips are then used without their sound.' },
  { id: 'training', name: 'Gym and sport', film: ['The hardest repetition with the face in the picture, then the relief.', 'Each person about equally often, from more than one side.', 'What happens between the sets: help, jokes, clapping hands.'],
    wish: 'The hardest efforts and the friendship between the sets, everybody about equally', music: 'A song with drive that gets louder once. Not the hardest one you have.', avoid: 'Ten clips of the same exercise from the same place. Choose the best three.' },
  { id: 'trip', name: 'Trips and city', film: ['Signs, food, hands, doors and streets, each still for five seconds.', 'People in front of something straight and level: it looks funny and well made.', 'The same friend in several places.'],
    wish: 'A playful reel of our trip, with the people more than the sights', music: 'Something with a clear groove that makes you nod.', avoid: 'Long turns over a view with nobody in it.' },
  { id: 'calm', name: 'Nature and quiet days', film: ['The hour before sunset, with the sun behind or beside people.', 'Small things: hands, steps, breath in cold air, water.', 'Somebody small in a wide place, walking.'],
    wish: 'Calm and warm: light, faces and small moments', approach: 'quiet', music: 'A slow or gentle song. A well-known rock song under calm pictures can be a good surprise.', avoid: 'Wind on the microphone. Shield it with your hand or your body.' },
  { id: 'night', name: 'Night and going out', film: ['Stand where a lamp or a shop window lights the faces.', 'Hold the camera with both hands: at night every shake turns into blur.', 'Dancing, laughing and hugging from close by.'],
    wish: 'The energy and the laughs of the night', approach: 'building', seconds: 30, music: 'A dance song with a clear drop.', avoid: 'Dark clips. Five clear ones make a better reel than twenty dark ones.' },
  { id: 'driving', name: 'Driving and moving', film: ['Look ahead through a clean windscreen, with the camera fixed.', 'Every few minutes a face, a hand or a stop outside.', 'Turns, tunnels and the arrival.'],
    wish: 'One flowing movement from leaving to arriving, with people in between', approach: 'flow', seconds: 30, music: 'A steady song that never stops.', avoid: 'Only road. Without people it stays an ordinary drive.' },
  { id: 'few', name: 'Only a few clips', film: ['Three different moments are enough for a short reel.', 'Each clip can be used for more than one part.'],
    wish: 'A short, strong reel of these moments', seconds: 15, music: 'A song that starts at once, without a long intro.', avoid: 'Asking for a long reel. It would repeat itself.' }
];
