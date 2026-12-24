# Sounds

How SilentFiles sounds, and why. Every sound has a material, a cause in the picture and a reason to be heard. Where nothing is
touched and no signal changes, there is silence.

## Rules

- **Computed, not recorded.** `web/foley.js` builds each sound from struck bodies, friction, motors and the electricity of a tube.
  There are no notes, bells or beeps. The same name and take always give the same samples.
- **One cause, one sound.** A control with a sound of its own never adds the common click.
- **The picture leads.** Sounds of a scene hang on the clock of its animations (`cue` in `web/dom.js`), not on a separate timer.
- **Silence is the default.** Things in the air, history that updates by itself, meters, idle machines and a resting pointer make no sound.
- **Music first.** While music or a film plays, all other sounds drop to a third, the static too. No sound ever pauses the music.
- **Never a crowd.** Eight sounds at most, one motor at most, and a repeated sound waits its turn.

## Machines

| Machine | Material | What is heard |
|---|---|---|
| Video recorder (sign-in) | Heavy tape, flap, gears | The tape leaves the pile, goes in, the flap falls, the tape is threaded. With a wrong password it is pushed back. |
| Television | Tube, relay, coil; raised buttons, rotary knob | Static, its own kind for each event. See below. |
| Cassette player | Thin hollow plastic, small springs | The cassette lands, the door shuts, the play key goes down. The flight is silent. |
| Keychain charm | Strap, ring, links, small cassette | It appears, swings out with a contact at each turn, then hangs in silence. |
| Tape deck (work on files) | Two bays, a motor for each kind of work | Engages, runs, ends. |
| Rack | Cassettes in slots | A cassette is pulled by the pointer, pressed, or passes while scrolling. |
| Files | Keycaps, light ticks | Buttons, selections, folders, drag and drop. |

The sign-in scene is the same on phones and computers. Only the distances differ, so its sound is the same too. On phones there is no
television among the files, so no picture changes are heard there.

## Static of the television

Static is the voice of the set. It comes with every change of the picture, starts with it and fades as fast as the picture stops
tearing. The bigger the event, the more of it. There is no endless hiss in front of the files.

| Event | Sound | Weight |
|---|---|---|
| Pointing at a file | `micro` | A breath |
| Opening a folder or file | `preview` | Soft |
| The item keys of the set | `channel` | Clear |
| A picture is on its way for more than 0.35 seconds | `seekRun`, then `signal` | Quiet, then clear |
| A damaged file, or one that can't be shown | `broken` | Unstable |
| No signal yet, on the sign-in page | `static` | Steady, soft |
| Passkey or code wanted; wrong password | `ask`; `denied` | Soft; unstable |
| Switching on, at sign-in or in the settings | `dive`, `warm` | Strong |
| Switching off, at sign-out or in the settings | `dark` | Strong |

A burst ends the one before it. While browsing fast, `micro` comes at most every 0.28 seconds, and each burst in a row is quieter,
down to 40%. The switch "Static of the television" in the settings turns off all of it except switching on and off. The picture
settings Clean and Switched off do the same.

## Change a sound

Edit its entry in `web/foley.js`, then in `web/`:

1. `deno task test:sounds` measures level, harshness, bass, clean ends and loops.
2. `deno task sounds` writes the table below.
3. `SHOTS=/tmp deno run -A tests/sounds/page.mjs` writes `/tmp/sounds.html`, where every sound can be compared with the one before it.

Earlier sounds stay in `web/tests/sounds/original.js` and `first.js`, so any of them can come back.

## All sounds

<!-- table -->

### Keys and choices

| Sound | Heard when | Made of | Length | Peak | Takes |
|---|---|---|---|---|---|
| `key` | Any key | keycap, hollow plastic shell | 0.09 s | 0.24 | 5 |
| `confirm` | The main key of a dialog | keycap, cabinet, steel catch | 0.14 s | 0.32 | 4 |
| `back` | Cancel, Close, Back | keycap, spring, hollow plastic shell | 0.13 s | 0.20 | 3 |
| `on` | Switch on | friction, steel catch, keycap | 0.08 s | 0.24 | 3 |
| `off` | Switch off | steel catch, keycap | 0.09 s | 0.20 | 3 |
| `tick` | Checkbox | relay, keycap | 0.05 s | 0.17 | 4 |
| `detent` | Tabs, single choices, lists of options | steel catch, hollow plastic shell | 0.06 s | 0.18 | 5 |
| `turn` | Sliders, twenty steps from end to end | relay | 0.03 s | 0.07 | 5 |
| `pick` | Selecting a row, opening a file | keycap, friction | 0.05 s | 0.12 | 4 |
| `open` | Opening a folder | steel catch, friction, hollow plastic shell | 0.17 s | 0.22 | 3 |
| `menu` | Menu or dialog opens | relay, hollow plastic shell | 0.08 s | 0.12 | 3 |
| `shut` | Menu or dialog closes without a key | hollow plastic shell, relay | 0.08 s | 0.10 | 3 |
| `grab` | Dragging starts | friction, steel catch, hollow plastic shell | 0.09 s | 0.13 | 2 |
| `drop` | Dropped on a folder | hollow plastic shell, cabinet | 0.16 s | 0.27 | 2 |
| `reject` | Dropped where it can't go | cabinet, hollow plastic shell, friction | 0.18 s | 0.18 | 2 |
| `done` | Something small worked | relay, steel catch, hollow plastic shell | 0.17 s | 0.20 | 3 |
| `error` | Something failed | relay, mains hum, static, cabinet | 0.32 s | 0.20 | 2 |
| `over` | Pointing at things. Now off unless switched on | relay | 0.03 s | 0.03 | 3 |

### Rack and keychain charm

| Sound | Heard when | Made of | Length | Peak | Takes |
|---|---|---|---|---|---|
| `pull` | A cassette comes out under the pointer | friction, hollow plastic shell | 0.20 s | 0.19 | 4 |
| `push` | It goes back | friction, hollow plastic shell | 0.17 s | 0.16 | 4 |
| `slot` | Scrolling the rack | hollow plastic shell | 0.05 s | 0.12 | 6 |
| `charmIn` | The charm appears | friction, chain, hollow plastic shell | 0.50 s | 0.09 | 3 |
| `charmSwing` | It swings out | friction, chain, hollow plastic shell | 1.50 s | 0.05 | 3 |
| `charm` | The charm is pressed | hollow plastic shell, friction, chain | 0.20 s | 0.11 | 4 |

### Cassette player and tape deck

| Sound | Heard when | Made of | Length | Peak | Takes |
|---|---|---|---|---|---|
| `dock` | The cassette lands in the player | friction, hollow plastic shell, cabinet, steel catch, spring | 0.21 s | 0.32 | 4 |
| `walkey` | Keys of the player | keycap, hollow plastic shell, spring | 0.10 s | 0.21 | 5 |
| `stow` | The player is put aside | keycap, hollow plastic shell, friction | 0.28 s | 0.12 | 2 |
| `fetch` | The player comes back | friction, hollow plastic shell, cabinet | 0.42 s | 0.10 | 2 |
| `latch` | The door opens, the old cassette leaves | steel catch, spring, hollow plastic shell, friction | 0.26 s | 0.25 | 3 |
| `glide` | Tape deck: a cassette flies in | friction | 0.36 s | 0.05 | 3 |
| `seat` | Tape deck: the cassette lands | hollow plastic shell, friction, spring | 0.16 s | 0.30 | 4 |
| `door` | The door shuts, player and tape deck | hollow plastic shell, cabinet, steel catch | 0.16 s | 0.32 | 3 |
| `roll` | Play goes down | hollow plastic shell, cabinet, steel catch, motor | 0.42 s | 0.34 | 2 |
| `pause` | Pause | keycap, steel catch, motor | 0.16 s | 0.22 | 3 |
| `resume` | Play again | keycap, steel catch, motor | 0.26 s | 0.24 | 3 |
| `wind` | Forward 10 seconds | keycap, motor, friction, hollow plastic shell | 0.34 s | 0.22 | 2 |
| `rewind` | Back 10 seconds | keycap, motor, friction, hollow plastic shell | 0.36 s | 0.22 | 2 |
| `change` | Next or previous video | keycap, spring, motor, steel catch, hollow plastic shell | 0.34 s | 0.26 | 2 |
| `stop` | The player is closed | hollow plastic shell, cabinet, steel catch, spring, keycap | 0.20 s | 0.28 | 3 |
| `autostop` | The last song ends | motor, spring, hollow plastic shell, cabinet, steel catch, keycap | 0.36 s | 0.32 | 2 |
| `load` | A cassette on the rack is pressed | hollow plastic shell, steel catch | 0.20 s | 0.30 | 3 |

### Video recorder

| Sound | Heard when | Made of | Length | Peak | Takes |
|---|---|---|---|---|---|
| `vhsOut` | The tape is taken up while the password is checked | video tape, friction | 0.27 s | 0.24 | 2 |
| `vhsIn` | The tape goes in | friction, video tape, hollow plastic shell, steel catch, motor, cabinet | 0.95 s | 0.42 | 2 |
| `thread` | The flight to the screen begins | relay, motor, steel catch, friction, cabinet | 0.86 s | 0.24 | 1 |
| `vhsBack` | Wrong password | relay, motor, friction, video tape | 0.42 s | 0.28 | 2 |

### Television

| Sound | Heard when | Made of | Length | Peak | Takes |
|---|---|---|---|---|---|
| `dive` | Into the screen, and the tube switches on | charge, friction, coil, relay, static, tearing static, mains hum | 1.60 s | 0.36 | 1 |
| `dark` | The tube switches off | relay, coil, tearing static, static, charge | 0.80 s | 0.34 | 1 |
| `warm` | The television is switched on in the settings | relay, coil, mains hum, charge, tearing static, static | 1.50 s | 0.34 | 1 |
| `micro` | The picture follows the pointer or the arrow keys | tearing static | 0.17 s | 0.03 | 8 |
| `preview` | A folder or file is opened and its picture comes up | tearing static, mains hum | 0.27 s | 0.07 | 6 |
| `channel` | The two item keys of the television | relay, tearing static, mains hum | 0.31 s | 0.13 | 7 |
| `signal` | A picture that took a while is found | tearing static, mains hum, relay | 0.36 s | 0.12 | 5 |
| `seekRun` | A picture is on its way, after 0.35 seconds | static, mains hum, tearing static | runs on | 0.04 | 1 |
| `broken` | A damaged file, or one the browser can't show | mains hum, tearing static, relay | 0.60 s | 0.13 | 5 |
| `ask` | Sign-in: the set asks for a passkey or a code | tearing static, charge, relay | 0.30 s | 0.08 | 3 |
| `denied` | Sign-in: the red card after a wrong password | relay, tearing static, mains hum | 0.42 s | 0.12 | 3 |
| `glitch` | The item is out of reach, the old picture stays | mains hum, static | 0.24 s | 0.10 | 3 |
| `panel` | Raised buttons of the television | keycap, cabinet, steel catch | 0.12 s | 0.25 | 5 |
| `tune` | The volume knob | steel catch, hollow plastic shell | 0.16 s | 0.24 | 4 |
| `static` | No signal yet, on the sign-in page | static, mains hum | runs on | 0.05 | 1 |

### Work on files

| Sound | Heard when | Made of | Length | Peak | Takes |
|---|---|---|---|---|---|
| `copyStart` | Copying: starts | hollow plastic shell, cabinet, steel catch | 0.26 s | 0.32 | 2 |
| `copyRun` | Copying: under way | motor | runs on | 0.16 | 1 |
| `copyEnd` | Copying: done | spring, hollow plastic shell, cabinet, steel catch, keycap | 0.24 s | 0.32 | 2 |
| `moveStart` | Moving: starts | friction, hollow plastic shell, cabinet, steel catch, spring | 0.24 s | 0.32 | 2 |
| `moveRun` | Moving: under way | motor | runs on | 0.16 | 1 |
| `moveEnd` | Moving: done | hollow plastic shell, cabinet, steel catch | 0.24 s | 0.36 | 2 |
| `uploadStart` | Uploading: starts | keycap, steel catch, hollow plastic shell, cabinet | 0.24 s | 0.32 | 2 |
| `uploadRun` | Uploading: under way | motor, static | runs on | 0.16 | 1 |
| `uploadEnd` | Uploading: done | steel catch, spring, hollow plastic shell, cabinet | 0.22 s | 0.30 | 2 |
| `downloadStart` | Packing and downloading: starts | hollow plastic shell, cabinet, steel catch, motor | 0.30 s | 0.30 | 2 |
| `downloadRun` | Packing and downloading: under way | motor | runs on | 0.16 | 1 |
| `downloadEnd` | Packing and downloading: done | motor, hollow plastic shell, cabinet, steel catch | 0.42 s | 0.28 | 2 |
| `compressStart` | Compressing: starts | cabinet, steel catch | 0.24 s | 0.32 | 2 |
| `compressRun` | Compressing: under way | motor, cabinet, friction | runs on | 0.16 | 1 |
| `compressEnd` | Compressing: done | cabinet, steel catch, hollow plastic shell | 0.20 s | 0.34 | 2 |
| `extractStart` | Extracting: starts | steel catch, spring, friction | 0.24 s | 0.28 | 2 |
| `extractRun` | Extracting: under way | motor, hollow plastic shell | runs on | 0.16 | 1 |
| `extractEnd` | Extracting: done | hollow plastic shell, cabinet, spring | 0.20 s | 0.30 | 2 |

### Trash and stopping

| Sound | Heard when | Made of | Length | Peak | Takes |
|---|---|---|---|---|---|
| `trash` | Moved to the trash, deleted | steel catch, spring, friction, hollow plastic shell | 0.24 s | 0.27 | 3 |
| `restore` | Undo | hollow plastic shell, steel catch | 0.20 s | 0.27 | 2 |
| `cancel` | Stop work | hollow plastic shell, cabinet, steel catch, motor, spring | 0.24 s | 0.30 | 2 |
