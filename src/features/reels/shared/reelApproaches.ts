/**
 * Ways to tell the same clips.
 *
 * Each is a way of editing that many people use, described by what it does. None of them knows what is in the clips:
 * what a clip shows is found out by looking at it. `needs` is what the clips must have for it, and is what "Let it
 * decide" goes by. The numbers are seconds, and they are limits that are checked, not a rhythm to follow.
 */
export type ReelApproach = {
  readonly id: string; readonly name: string;
  /** For the page: what the reel will be like. */
  readonly hint: string;
  readonly needs: string; readonly recipe: string;
  /** The usual length of a shot, and the shortest one that is allowed. */
  readonly usual: readonly [number, number]; readonly shortest: number;
  /** How many scene changes may be more than a cut, and how many times several pictures may be on screen at once. */
  readonly softJoins: number; readonly panels: number;
  /** Shots that all stay about equally long are its style. Everywhere else they are a flaw. */
  readonly even?: true;
};

export const REEL_APPROACHES = [
  { id: 'building', name: 'Builds to a moment', hint: 'Starts calm with somebody arriving or getting ready, grows, and has one high point that everything leads to.', usual: [2.5, 5], shortest: 1.2, softJoins: 4, panels: 2,
    needs: 'Something that happens: a start, an effort or an event, and one moment that stands above the rest.',
    recipe: 'Open with somebody arriving, setting off or getting ready, or with the place just before something happens. Raise the energy step by step: longer shots first, then a little shorter, more movement, closer pictures. Everything points at one high point at about two thirds. Give it the most room of all: see it begin, see it happen, see what it does to the faces. Then let go: relief, laughter, everybody together, somebody leaving. Two or three times something other than a cut marks a new chapter.' },
  { id: 'companion', name: 'Being there', hint: 'Few, long shots with the real sound. Feels like spending the day with them.', usual: [4, 8], shortest: 2.5, softJoins: 2, panels: 1,
    needs: 'People with character, real talk, laughter or honest effort, and clips that hold up for five seconds and more.',
    recipe: 'Let things happen in full. A whole attempt, a whole joke, a whole look, never cut away in the middle. Few shots, each one chosen because something real happens in it. Bring up the real sound where it says something, and let the music stop for the best of it. Nothing decorated. The pleasure is to be there.' },
  { id: 'quiet', name: 'Quiet moments', hint: 'Calm and warm. Light, hands, faces and places get time.', usual: [3.5, 7], shortest: 2.5, softJoins: 5, panels: 1,
    needs: 'Clips with beautiful light, a place with atmosphere, small gestures or landscape, filmed fairly steadily.',
    recipe: 'Look instead of tell. Alternate a place, a detail and a person. Each shot stays until something in it has completed: a wave arrives, a cup is put down, a glance turns into a smile. Slow changes into the next picture are welcome where time or place changes. Choose the pictures for their light and their composition. The high point is not loud. It is the most beautiful or the most tender picture, and it stays longest.' },
  { id: 'rhymes', name: 'Pictures that answer each other', hint: 'Each shot picks up a shape, a pose or a movement of the last one, across places and people.', usual: [1.8, 4], shortest: 1, softJoins: 2, panels: 3,
    needs: 'The same kind of action, pose, shape or framing in several clips, by several people or in several places.',
    recipe: 'Join two shots because the second one answers the first: the same gesture by somebody else, the same direction of travel, the same shape, the same place of the subject in the picture. Start with two slow, clear pairs so that it is understood. Then let it become quicker. Break the pattern once, on purpose, with a face or a wide view. Show the best pair side by side, with both actions in step. End on the strongest rhyme of all, or on the picture the reel began with, now changed.' },
  { id: 'flow', name: 'One long movement', hint: 'The camera seems never to stop: every shot carries on where the last one was heading.', usual: [2, 4.5], shortest: 1.2, softJoins: 6, panels: 0,
    needs: 'Clips in which the camera or the subject travels: driving, walking, water, following somebody, turning to a view.',
    recipe: 'Every shot travels, and the next one takes over its direction and speed. What leaves on the right is followed by something moving to the right. Sliding from one picture to the next in that same direction carries it over a change of place. Never turn around without a still or a frontal shot in between. Twice the movement comes to rest in a wide view that stays, and that rest is what makes the rest feel fast.' },
  { id: 'collage', name: 'Many things at once', hint: 'Two or three pictures share the screen, move in, and give way to one big picture.', usual: [2.5, 5], shortest: 1.2, softJoins: 2, panels: 5,
    needs: 'Several people or places doing comparable things, or many upright clips for a wide reel or wide clips for an upright one.',
    recipe: 'Let the layout tell the story. Several pictures at once mean "all of this at the same time" or "each in their own way". One picture alone means "now look at this". Alternate them, and vary the layout: halves, columns, one large with two small. Put pictures together that belong together and in which the same thing happens at the same time. The high point is always one single picture that fills the screen.' },
  { id: 'details', name: 'Close first, then the whole', hint: 'Hands, textures and small steps, quick and tactile, answered by a wide view.', usual: [1.2, 3], shortest: 0.8, softJoins: 1, panels: 2,
    needs: 'Close shots of hands, objects, tools, food, clothes or machines, and wider shots that show what they were for.',
    recipe: 'Tell each small step with as little as possible: the hand reaches, it is already done. Three to five close shots in a row, and then one wide shot that answers them and stays twice as long. Let the real sound of contact be heard where there is one. Leave out every step that people understand without seeing it. Do that three times, each time with more at stake.' },
  { id: 'action', name: 'Action on the beat', hint: 'Energetic. Whole attempts and their landings, with the hits of the song on the hits of the action.', usual: [1.5, 4], shortest: 0.8, softJoins: 2, panels: 2,
    needs: 'Physical action with a clear moment of impact or completion: jumps, lifts, splashes, turns, throws, a car passing.',
    recipe: 'The landing belongs on the beat, not the cut. Show each action from just before it starts until just after it is done, because the moment after is what people feel. Alternate single quick actions with one longer sequence. Between them put a second of life: a laugh, a walk, a look. Use the quieter part of the song for faces and the way there. The best action comes last, with the most room before it, and then a reaction.' },
  { id: 'tableau', name: 'Straight and playful', hint: 'Still, level, well-ordered pictures in an even rhythm, with dry humour.', usual: [1.8, 3], shortest: 1.4, softJoins: 0, panels: 2, even: true,
    needs: 'Still and level shots with order in them: fronts of buildings, objects, symmetrical places, people who stand and look.',
    recipe: 'Every picture is a small stage: the camera is still, the subject is in the middle or clearly placed, the lines are straight. Even, regular lengths, always on the beat. The humour comes from order: the same framing with something different in it, a very wide view after a very close one, somebody who looks into the camera a beat too long. No decoration at all.' }
] as const satisfies readonly ReelApproach[];
export type ReelApproachId = (typeof REEL_APPROACHES)[number]['id'];
export const reelApproach = (id: unknown): ReelApproach | undefined => REEL_APPROACHES.find(item => item.id === id);
export const isReelApproach = (id: unknown): id is ReelApproachId => reelApproach(id) !== undefined;
