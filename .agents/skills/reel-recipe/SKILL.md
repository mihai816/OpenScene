---
name: reel-recipe
description: >
  Make an uplifting short vertical video the same way every time: one true idea,
  a person first, a build, a payoff and a kind ending. For inspiring, positive,
  lifestyle and fun reels that people send to a friend, without clickbait. Use
  when the user asks for an inspiring, uplifting, feel-good, positive, lifestyle
  or wholesome reel, or pastes a line that starts with "Recipe:".
allowed-tools: getProjectTimeline, planTemplateReel, createReel, watchProjectEdit, createProjectEdit
---

# Reel recipe

The aim is a video that a stranger watches to the end and sends to one person. Never one that tricks somebody into staying.

Uplifting is not slow. A calm montage with a quote over it is scrolled past. The feeling needs a moment that can be seen: a laugh, a struggle that ends well, a surprise, friends reacting to each other.

Work through the six steps in order. Where the user asked for something else, such as their own words, a length, a format or a song, do what they asked and keep the rest of the recipe.

## 1. One sentence

Call `getProjectTimeline`. The notes on the videos say what each one shows. Do not watch the footage: the reel tool does that itself.

Write one sentence: "After this video, somebody feels ___ because they saw ___." Pick the feeling from this table. It decides the format.

| Feeling | What has to be in the footage | templateId |
|---|---|---|
| Real and close: "I was there with them" | Clips from one day, session or trip, in the order they were filmed | `clean-cut` |
| Proud of the effort: "I could do that too" | One person fresh and then near the end, or one whole set that gets hard and is finished | `first-rep-last-rep`, `count-the-reps` |
| Together: "I want friends like that" | Several people sharing one thing, with their faces in view | `which-one-are-you`, `rep-relay` |
| Delight: "I did not see that coming" | A real reaction, reveal or surprise | `wait-for-it` |
| A good day: "I want to go there" | Clips from one day, trip or event | `day-in-seconds` |
| A friendly game: "which would I pick?" | People or things that can be compared side by side | `who-did-it-best`, `pick-one` |

- **Clean first.** When the user left the style open, or asks for something clean, refined, cinematic, calm, natural or without text, take the first row, `clean-cut`. It puts no words on the screen, keeps the whole picture, goes through the clips in the order they were filmed and is cut to the user's own song. The feeling has to come from the pictures and the music.
- Take another row only when the user asks for what it has: words on screen, a question, a count, a game or names. When two of those rows fit, take the one that uses more of the videos.
- When the user asks for words on screen and no row fits, use templateId `feel-good` and put the feeling in the wish. It chooses the format itself and keeps this voice.
- When no video shows a person, make the reel all the same, with `day-in-seconds` or `feel-good`. Tell the user in step 6 that it will hold fewer people than one with a face in it, and what to film.

**From a Recipe line.** A message with a line that starts with `Recipe:` repeats an earlier reel on new footage. Take the templateId, the feeling, the seconds, the sound and, when it names them, the framing, the style and the clips' sound from that line and go to step 3. Pass its ending as it stands, also when it is empty. Do not pass its opening: those words were about other footage. Name its form in the wish instead, such as: Open with a question like "First rep or last rep?".

## 2. The voice

Every word on screen and in the post text follows these rules. Words the user wrote themselves are used as they are. A `clean-cut` reel has no words on screen, so for it these rules are about the post text.

- **True and about this video.** It says what is really seen. A line that fits any video is worthless.
- **Warm.** Nobody in the video is the joke. Laugh with people, never at them. Nothing about a body, looks, age or origin. Progress is what somebody does, not how they look.
- **From the video.** The words come from what happens in it. When the user asks for a quote or a saying and gives none, write one plain line of your own about what is seen, pass it as the `ending`, put no name under it, and say that you wrote it.
- **An invitation, not an order.** At most one, at the end, in at most five words: "Send this to a friend", "Your turn", "Same time tomorrow?". Never "Follow for more", "Like if", an order to comment, or a prize.
- **No bait.** Not "You won't believe", "Wait for the end", "Nobody was ready", "POV", no made-up numbers, no shouting, and nothing the video does not pay off.

Openings that work in this voice, at most six words: a small honest question the video answers ("Who finishes the last rep?"), the moment named plainly ("Last set of the year"), an invitation ("Come train with us"), or a playful dare that is kind ("Try not to smile").

## 3. Make it

Plan with `planTemplateReel`:

- `templateId` from step 1.
- `wish`: what the video is about, the feeling, and the voice, in under 400 letters. For example: "Friends finishing a hard set together. Proud and warm. The opening says what is really seen. Nobody is made fun of. No orders to comment."
- `seconds`: 30, unless the user named a length. "About 45 seconds" names one.
- `sound`: the first of these that applies. The user brought a song: leave `sound` out and pass `musicAssetId`. The user will add a song in the app they post to: `none`. Everything builds to one moment: `tension`. Anything else: `sunny`. Use `phonk` only when the user asks for something hard.
- `hook`: on the first plan, only words the user gave. Otherwise leave it out, so the opening comes from what the model sees.
- `ending`: three formats end by telling viewers to comment a number. When the format is `rep-relay`, `which-one-are-you` or `pick-one`, pass an invitation from step 2 in its place, such as "Send this to a friend". Leave it out for the other formats: their endings already ask kindly, and `feel-good` replaces such an ending itself.
- `weight`: only when the user said it.
- For `clean-cut`: pass no `hook` and no `ending`. Pass a song of the user's as `musicAssetId` whenever the project has one, and when it has several and the user named none, choose by title and say which, because you cannot hear them. Never a built-in beat unless the user asks for one: with no song, leave `sound` and `musicAssetId` out, the clips are heard as they are, and you tell the user to add a song when posting.
- `framing`: only when the user says how the picture should sit in the upright frame. The whole picture over a blurred copy of itself is `soft`, the whole picture in its original shape with nothing behind it is `plain`, and three videos below each other is `stack`. Left out, the picture is cut to fill the screen, except for `clean-cut`, which keeps the whole picture over a blurred copy by itself. A `clean-cut` of wide videos with `plain` comes out as a wide video, 1920 by 1080, not an upright one: the plan says "wide". Tell the user, because the app they post to decides how it is shown.
- `style`: for `clean-cut` only, and only when the user asks for a way of cutting. Left out, it is calm. `converging` cuts between the two halves of the day, faster and faster, until both are on screen, and keeps smiles out. `kinetic` is quick cuts that go closer, with one long take and one slowed moment. `faces` stays with the people in long shots that slowly move closer. `chapters` opens on a glimpse of the ending and goes through the day in parts with black between them. `composed` is black and white, shows a moment whole and then closer, and holds the last picture.
  When the user names a filmmaker, choose the style whose habits are nearest to what that person's editing is known for: Christopher Nolan `converging`, Martin Scorsese `kinetic`, Steven Spielberg `faces`, Quentin Tarantino `chapters`, Akira Kurosawa `composed`. For anybody else decide the same way, and stay calm when nothing is near. In the hand-over say which habits were taken, in a sentence. Never say that the reel is that person's work or looks like their films: it borrows a few habits of cutting, on other footage. Do not pass a `look` with a style unless the user asked for one, because each style brings its own.
- `clipSound`: only when the user says how the sound of their clips should go with the music. Heard all the way, lower where little happens and louder at the big moments, is `follow`. Heard only where a voice or a knock stands out is `moments`. Music only is `off`. You cannot hear the result, so say in the hand-over that this is how it was mixed and ask the user to listen.

Read the returned summary. If the opening breaks the voice, plan a second time with the same arguments and, as `hook`, the line of `otherHooks` that keeps the voice. Plans save nothing and take seconds once the clips are looked at. Then call `createReel` with the planId of the plan you want. If the tool says the footage does not fit, use the format it suggests and keep the feeling.

## 4. Look at it

Call `watchProjectEdit` once on the saved reel, with `atMs`: 0, 1000, 2000, then twelve more times spread evenly over the rest, the last one 500 ms before the end. Answer each question from the pictures:

1. Does the first picture show a person with an expression, and can the opening be read and understood without sound?
2. Do two pictures in a row ever look the same?
3. Does the ending add something: the answer, the laugh afterwards, the result? The opening shown again does not count.
4. Would every person in it gladly share this picture of themselves? Is every head inside the frame?
5. Does every word on screen keep the voice of step 2?
6. Does the feeling from step 1 arrive? If a stranger would not feel it, say that plainly.
7. Does it read as one story: does each picture follow from the one before, and does the last one feel like an ending?

For `clean-cut`, questions 1 and 5 are about the pictures only: there are no words to read. Its plan notes say when two clips are shown at once and when a clip's own sound comes up over the music. You cannot hear the reel, so repeat those times in the hand-over and ask the user to listen to them.

## 5. Fix once

- A word that breaks the voice or cannot be read: `createProjectEdit` with `title.update` and new words for what that picture shows. `getProjectTimeline` of the saved reel lists the titles with their ids. A name for a person says what their face or their movement does, kindly. Never put a placeholder on screen.
- A weak first picture: plan again with another opening from `otherHooks`.
- A stretch where nothing changes, or a picture that breaks the story: plan again with `assetIds` listing every video except that one.
- The wrong format for the feeling: plan again with the other templateId of its row.
- A head cut off by the frame, or anything else you cannot change: do not try. Give the time in step 6.

One round of fixes, then stop. Save at most two reels for one request unless the user asks for more, and say which one is the newer.

## 6. Hand it over

Keep the reply short:

- The name of the saved reel, never its id. The sentence from step 1, and what you saw in step 4. Say what you could not check: you cannot hear the sound.
- The other openings that keep the voice, so the user can choose.
- A post text that you write in the same voice: one true line and at most one invitation. The caption from the tool usually asks for comments, so do not use it as it is. Add the hashtags the tool returned, without any that names a place or a person the notes do not confirm.
- A reminder to read every name and number on screen before posting, and to ask the people in the video.
- When the footage held the reel back, one thing to film next time: faces first, the camera still, room above heads, and five more seconds after it is over, because reactions come late. For `clean-cut` the camera may be held wide: the whole picture is kept.
- Last, on its own line, so the same video can be made again from new footage:
  `Recipe: <templateId> · <feeling> · opening "<words>" · ending "<words>" · <seconds> s · <sound>`
  When you passed a `framing`, add it at the end: ` · <framing>`. After it, a `style` as ` · style <style>` and a `clipSound` as ` · clips <clipSound>`. For a song of the user's, write its name as the sound. For `clean-cut` the opening and the ending are empty: `opening "" · ending ""`.

## Do not

- Promise views, reach or followers.
- Invent a real name, a number, a weight or a place, or put words in somebody's mouth.
- Add cuts, effects or louder music to rescue a weak idea. Choose another moment or another format.
- Compare bodies, or show somebody at their worst for a laugh.
