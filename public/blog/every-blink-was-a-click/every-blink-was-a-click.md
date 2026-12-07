# Every blink was a click.

The problems we hit building Relay, and what we still haven't solved.

By Mofe Atanda · December 2026

The first version of Relay's eye cursor had a bug that made it useless. You moved the cursor by looking at the screen and you clicked by closing your eyes. So every blink was a click, and you could open things just by looking around.

Relay does two jobs. You mouth a word with no sound and the laptop says it out loud. And if you can't use your hands, you move the cursor with your eyes. We built it for people with ALS, a stroke or a spinal cord injury high in the neck, who can often still move their lips and eyes.

I'm a high school senior in Bakersfield, and I built Relay with my co-founder for the 2026 Congressional App Challenge. This post is about the problems that took us the longest.

The [Relay site](https://relay.warpfield.me/) has the full story, and you can watch the [3 minute demo video](https://vimeo.com/1239316171) we submitted to the Congressional App Challenge.

## Telling a blink from a click

We needed to know how long a normal blink lasts. Eyeblink8 is a public set of videos with about 40 minutes of four people and 408 labeled natural blinks. The longest natural blink in it lasted about 0.8 seconds.

So we made the rule about time. A closure counts as a click only if your eyes stay shut for 1.0 to 2.5 seconds. Anything shorter is a blink and Relay ignores it. Anything longer cancels. After a click, Relay also ignores any closure that starts in the next 0.6 seconds.

Try the rule with your own eyes

The needle moves in real time, so one pass takes 3 seconds. Watch one pass. When it starts again, close your eyes and open them when you think it has reached the green part.

![A bar from 0 to 3 seconds. Under 1.0 second is a blink and is ignored. From 1.0 to 2.5 seconds is a click. Past 2.5 seconds cancels. A needle crosses the bar in real time.](timing.gif)

If you opened them early, Relay would have called it a blink. In the real demo you hear a tick at 1 second and a low tone at 2.5 seconds.

[Try the eye gaze demo](https://relay.warpfield.me/gaze.html)

The other half was deciding what "shut" means. One fixed cutoff didn't work for everyone, so Relay learns how open your eyes have been over the last 4 seconds and treats them as shut when they fall below 42% of that.

We ran the new rule on the same 40 minutes of video. It caught 70 of 72 deliberate closures, and normal blinking set off 3 accidental clicks. We set the timing from this video and tested on it too, so we don't know yet how it holds up on new people.

## The cursor moved right before the click

Fixing the blinks showed us the next problem. When your eyelids come down, the tracker sometimes reads it as you looking down. So the cursor slid away right before the click landed, and you could pick the wrong thing even though you had been looking at the right one.

We stopped trusting the cursor during a closure. Relay records the moment your eyelids start to fall and clicks on what you were looking at just before that.

Where the click lands

![Two panels, each with a tile A above a tile B. The cursor starts on A and slides down to B as the eyes close. Without the fix the click lands on B. With Relay's fix the click lands on A.](cursor.gif)

## A wrong word is worse than no word

Relay's lip reading doesn't come with a list of words. You teach it your own. You mouth each word three times and Relay saves how your mouth moved. When you mouth one later, it compares the movement to your recordings and says the closest match. So it can learn a name or any word you need. The web demo can also keep learning from your answers after the first three tries.

The trouble is that there is always a closest match. If you mouth a word Relay has never seen, one of your saved words is still the closest, and Relay would say it. The person using it may not be able to correct it. So we added a check. Relay only speaks when it's confident enough, and otherwise it stays quiet.

We tested this on GRID, a public set of research videos of people speaking.

How often Relay is right

Lip reading on GRID videos, with each word taught three times.

![With 4 words to choose from, the top guess was right 89.6% of the time and Relay was right 97.3% of the times it spoke. With 12 words, 74.4% and 89.2%.](bars.png) [Try the lip reading demo](https://relay.warpfield.me/speak.html)

The cost is that Relay sometimes says nothing, and the person has to mouth the word again. And 12 words is a short list. Both numbers dropped when we went from 4 words to 12, so longer lists are the hard part.

## The headset

![The Relay prototype: black over-ear headphones with a circuit board on the headband, wires down to a sensor board on one ear cup, and gel pads on the ear cushions](https://relay.warpfield.me/prototype.jpg)

The prototype. Headphones, two muscle sensors, gel pads and a small board on top.

Your jaw muscles move when you mouth a word, even with no sound. The headset is a pair of headphones with gel pads on the ear cushions that touch your jaw. A sensor on each ear cup reads the muscle activity through your skin, and a board on the headband reads both sides 100 times a second and sends it over Bluetooth. The camera sees your lips, and the headset reads the muscle activity under your skin that a camera can't see. The laptop app uses both.

The parts cost about \$65. That's an estimate, and it breaks down to \$15 for the board, \$25 for two sensors, \$6 for gel pads, \$4 for wires and \$15 for the headphones. The devices that let people talk with their eyes cost about \$15,000.

We built the headset and it works. The numbers in this post came from a webcam alone, and the web demos are camera only, so they don't show what the headset adds.

## Why I care about this

My grandpa had a speech disorder that slurred his words. He could still talk, but people had trouble understanding him. His lips and jaw still moved when he talked, so we tried Relay with him.

Those tries aren't in any number above. Everything we measured came from public research videos, and GRID is people with typical speech. Testing with the people Relay is for is the biggest thing we haven't done.

## What's next

We want a caregiver view that shows how a person's speech is changing over time, with their permission. We also want Relay on a phone, so nobody needs a laptop to use it.

The headphones are heavy to wear all day. We designed a lighter band that hooks over your ears and rests on the back of your neck, with two pads on each jaw muscle. On paper it weighs about 58 grams. We haven't built it yet.

![Design for the next Relay headset: a thin black band with ear hooks, gold jaw pads and a small pod at the back](https://relay.warpfield.me/headset.jpg)

The next design. This is a CAD render.
