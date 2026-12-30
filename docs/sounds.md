# Sounds: Magnetic Transport Audio (MTA) 2.1

How SilentFiles sounds, and why. This is the one specification; it replaces every earlier one. Every sound has a material, a cause in the picture and a reason to be heard. Where nothing is
touched and no signal changes, there is silence.

## Rules

- **Computed, not recorded.** `web/foley.js` builds each sound from struck bodies, friction, motors and the electricity of a tube.
  There are no notes, bells or beeps. The same name and take always give the same samples.
- **One cause, one sound.** A control with a sound of its own never adds the common click.
- **The picture leads.** Sounds of a scene hang on the clock of its animations (`cue` in `web/dom.js`), not on a separate timer.
- **Silence is the default.** Things in the air, history that updates by itself, meters, idle machines and a resting pointer make no sound.
- **Music first.** While music or a film plays, everything else steps back and stays audible. No sound pauses or lowers the music.
- **Never a crowd.** Eight sounds at most, two of the same, one motor, one burst of static. A repeated sound waits its turn.
- **Nothing late.** A sound whose picture was replaced or cut short is ended or never starts.

## Machines

| Machine | Material | What is heard |
|---|---|---|
| Video recorder (sign-in and videos) | Heavy tape, flap, gears | The tape leaves the pile or its row, goes in, the flap falls, the tape is threaded. With a wrong password it is pushed back. After a video the television gives it back. |
| Sleeve and owner tape (first setup) | Cardboard, the same recorder | The sleeve lands after its turn, the code opens the set or is refused, the tape slides out of its sleeve. The recorder takes it in only after the server has saved the owner; without that it is pushed back. The flight is silent. |
| Television | Tube, relay, coil; raised buttons, rotary knob | Static, its own kind for each event. See below. |
| Cassette player | Thin hollow plastic, small springs | The cassette lands, the door shuts, the play key goes down. The flight is silent. |
| Keychain charm | Strap, ring, links, small cassette | It appears, swings out with a contact at each turn, then hangs in silence. |
| Tape deck (work on files) | Two bays, a motor for each kind of work | Engages, runs, ends. |
| Rack ("Opened lately" and pinned items) | Cassettes in slots, lighter and drier than the player | A cassette is pulled by the pointer, pressed, pinned, or passes while scrolling. The history itself changes in silence. |
| Slide viewer | Dry plastic, card and film, a spring, a relay | The slide comes loose, the viewer brakes on its rubber feet, the slide locks, the lamp clicks on. No static: it has no tube. The move to the glass and through it is silent. |
| Microfiche reader | Thin film, cast iron, a pane of glass, a tray on rails | The film leaves its sleeve, the reader comes to rest on its feet, the pane shuts on the film. For another page the tray glides and catches. No static: it has no tube. |
| Printer (Word, Excel, PowerPoint) | Hollow plastic, needles, a ribbon, paper | The printer comes down on its feet. The needles print line by line while the paper moves up, and the paper is torn off at the end. Scrolling is silent. |
| Computing terminal | Rubber rollers, a steel frame, a floppy drive | The disk comes loose, the archive rolls away, the terminal brakes in its place, the disk drops onto its spindle, the glass lights up. The drive is heard only while a file is read or written. Going closer to the glass is silent. |
| Files | Keycaps, light ticks | Buttons, selections, folders, drag and drop. |

The sign-in scene is the same on phones and computers. Only the distances differ, so its sound is the same too. On phones there is no
television among the files, so no picture changes are heard there.

## Static of the television

Static is the voice of the set. It comes with a change of the picture, never without one. The bigger the event, the more of it.

| Event | Sound | Seconds | Weight |
|---|---|---|---|
| Another file of the same kind | `micro` | 0.12 | Light |
| Another kind of picture | `preview` | 0.36 | Clear |
| Previous and next item on the set | `channel` | 0.36 | Clear |
| A preview that takes longer than 0.35 seconds | `seekRun`, then `signal` | until it is there, at most about 5; 0.2 | Quiet, then clear |
| A file without a preview | `unsupported` | 0.19 | Dull |
| A damaged picture or video | `broken` | 0.4 | Unstable |
| The item is out of reach | `glitch` | 0.24 | Uneasy |
| Passkey or code wanted; wrong password | `ask`; `denied` | 0.3; 0.42 | Soft; unstable |
| Signed in; signed out | `dive`; `dark` | 2.1 of static, dying away under the files; 0.4 | Strong |
| Switched on; switched off in the settings | `warm`; `cool` | 0.8 of static; 0.32 | Strong |
| Another picture setting | `mode` | 0.14 | Soft |
| No signal, on the sign-in page | `static` | runs on, strong for three seconds, then at 70% | Clear |

- News about the same item, such as a folder that changed, renews the picture without tearing and without static.
- An upload ends on the shelf: `door` and `glide` while the cassette is taken out and carried, `seat` when it is pushed into its slot, a `slot` for each one behind it.
- Selecting many files does not change the picture, so the television is silent. The tape that is pulled out of its slot has the `pull` of the rack, and going back in the `push`. Several at once sound once.
- A burst ends the one before it. While only pointing, one comes at most every 0.28 seconds, and each in a row is quieter, down to 40%.

## Objects and volumes

**Settings, Appearance, Sounds** has one switch and one volume for everything, and below them the same for each object:

| Object | In the settings |
|---|---|
| `controls` | Buttons and menus |
| `tv` | Television, with its keys and its static |
| `recorder` | Video recorder, and the keys of a film |
| `player` | Cassette player and keychain |
| `rack` | Cassettes and rack |
| `slides` | Slide viewer |
| `fiche` | Microfiche reader |
| `printer` | Printer |
| `pc` | Computing terminal |
| `search` | File search |
| `work` | Copying, moving and other work |
| `alerts` | Results and warnings |

- **50%** is where all of them start. The main volume goes up to about 2.6 times that, one object to about 1.6 times. With both
  all the way up, the eight loudest sounds at once still stay below the limit.
- Off for everything is silent mode. The knob of the television turns the main volume in steps of 10%, and a press switches it off and on.
- A switch that goes on, or a slider that is let go, plays a sample of its object.
- The static of the sign-in page has a switch of its own. A tick while pointing at things is off at first.

The choices are kept in this browser. In a tab that is not in view all sounds pause, music goes on.

## Families

A family tells how much of a sound stays under music or a film.

| Family | Under music |
|---|---|
| `controls` | 60% |
| `hardware` | 35% |
| `transport` (keys of the player) | 60% |
| `accessory` (charm) | 30% |
| `work` | 35% |
| `alerts` | 60% |
| `static` | 35% |
| `ambience` | 25% |

## Change a sound

Edit its entry in `web/foley.js`, then in `web/`:

1. `deno task test:sounds` measures level, harshness, bass, clean ends and loops.
2. `deno task sounds` writes the table below.
3. `SHOTS=/tmp deno run -A tests/sounds/page.mjs` writes `/tmp/sounds.html`, where every sound can be compared with the one before it.

Earlier sounds stay in `web/tests/sounds/original.js`, `first.js` and `third.js`, so any of them can come back.

## All sounds

<!-- table -->

### Keys and choices

| Sound | Heard when | Made of | Object | Family | Length | Peak | Takes |
|---|---|---|---|---|---|---|---|
| `key` | Any key | keycap, hollow plastic shell | controls | controls | 0.08 s | 0.24 | 5 |
| `confirm` | The main key of a dialog | keycap, cabinet, steel catch | controls | controls | 0.12 s | 0.32 | 4 |
| `back` | Cancel, Close, Back | keycap, spring, hollow plastic shell | controls | controls | 0.13 s | 0.20 | 3 |
| `on` | Switch on | friction, steel catch, keycap | controls | controls | 0.08 s | 0.24 | 3 |
| `off` | Switch off | steel catch, keycap | controls | controls | 0.09 s | 0.20 | 3 |
| `tick` | Checkbox | relay, keycap | controls | controls | 0.05 s | 0.17 | 4 |
| `detent` | Tabs, single choices, lists of options | steel catch, hollow plastic shell | controls | controls | 0.06 s | 0.18 | 5 |
| `turn` | Sliders, twenty steps from end to end | relay | controls | controls | 0.03 s | 0.07 | 5 |
| `pick` | Selecting a row, opening a file | keycap, friction | controls | controls | 0.05 s | 0.12 | 4 |
| `open` | Opening a folder | steel catch, friction, hollow plastic shell | controls | controls | 0.17 s | 0.22 | 3 |
| `menu` | Menu or dialog opens | relay, hollow plastic shell | controls | controls | 0.08 s | 0.12 | 3 |
| `shut` | Menu or dialog closes without a key | hollow plastic shell, relay | controls | controls | 0.08 s | 0.10 | 3 |
| `grab` | Dragging starts | friction, steel catch, hollow plastic shell | controls | controls | 0.09 s | 0.13 | 2 |
| `drop` | Dropped on a folder | hollow plastic shell, cabinet | alerts | alerts | 0.16 s | 0.27 | 2 |
| `reject` | Dropped where it can't go | cabinet, hollow plastic shell, friction | alerts | alerts | 0.18 s | 0.18 | 2 |
| `done` | Something small worked | relay, steel catch, hollow plastic shell | alerts | alerts | 0.17 s | 0.20 | 3 |
| `error` | Something failed | relay, mains hum, static, cabinet | alerts | alerts | 0.32 s | 0.20 | 2 |
| `over` | Pointing at things. Now off unless switched on | relay | controls | controls | 0.03 s | 0.03 | 3 |

### Rack and keychain charm

| Sound | Heard when | Made of | Object | Family | Length | Peak | Takes |
|---|---|---|---|---|---|---|---|
| `pull` | A cassette comes out under the pointer | friction, hollow plastic shell | rack | hardware | 0.20 s | 0.19 | 4 |
| `push` | It goes back | friction, hollow plastic shell | rack | hardware | 0.17 s | 0.16 | 4 |
| `slot` | Scrolling the rack | hollow plastic shell | rack | hardware | 0.05 s | 0.12 | 6 |
| `rackSeat` | An item is pinned and reaches its slot | hollow plastic shell | rack | hardware | 0.11 s | 0.16 | 3 |
| `charmIn` | The charm appears | friction, chain, hollow plastic shell | player | accessory | 0.50 s | 0.09 | 3 |
| `charmSwing` | It swings out | friction, chain, hollow plastic shell | player | accessory | 0.16 s | 0.05 | 5 |
| `charm` | The charm is pressed | hollow plastic shell, friction, chain | player | accessory | 0.20 s | 0.11 | 4 |

### Cassette player and tape deck

| Sound | Heard when | Made of | Object | Family | Length | Peak | Takes |
|---|---|---|---|---|---|---|---|
| `dock` | The cassette lands in the player | friction, hollow plastic shell, cabinet, steel catch, spring | player | hardware | 0.21 s | 0.32 | 4 |
| `walkey` | Keys of the player | keycap, hollow plastic shell, spring | player | transport | 0.10 s | 0.21 | 5 |
| `mute` | Mute | relay, keycap | player | transport | 0.07 s | 0.12 | 2 |
| `unmute` | Sound on again | keycap, relay | player | transport | 0.07 s | 0.13 | 2 |
| `spot` | The position slider is let go | friction, keycap, steel catch | player | transport | 0.12 s | 0.13 | 3 |
| `stow` | The player is put aside | keycap, hollow plastic shell, friction | player | hardware | 0.28 s | 0.12 | 2 |
| `fetch` | The player comes back | friction, hollow plastic shell, cabinet | player | hardware | 0.42 s | 0.10 | 2 |
| `latch` | The door opens, the old cassette leaves | steel catch, spring, hollow plastic shell, friction | player | hardware | 0.26 s | 0.25 | 3 |
| `glide` | Tape deck: a cassette flies in | friction | work | work | 0.36 s | 0.05 | 3 |
| `seat` | Tape deck: the cassette lands | hollow plastic shell, friction, spring | work | work | 0.16 s | 0.30 | 4 |
| `door` | The door shuts, player and tape deck | hollow plastic shell, cabinet, steel catch | player | hardware | 0.16 s | 0.32 | 3 |
| `roll` | Play goes down | hollow plastic shell, cabinet, steel catch, motor | player | hardware | 0.42 s | 0.34 | 2 |
| `pause` | Pause | keycap, steel catch, motor | player | transport | 0.16 s | 0.22 | 3 |
| `resume` | Play again | keycap, steel catch, motor | player | transport | 0.26 s | 0.24 | 3 |
| `wind` | Forward 10 seconds | keycap, motor, friction, hollow plastic shell | player | transport | 0.34 s | 0.22 | 2 |
| `rewind` | Back 10 seconds | keycap, motor, friction, hollow plastic shell | player | transport | 0.36 s | 0.22 | 2 |
| `change` | Next or previous video | keycap, spring, motor, steel catch, hollow plastic shell | recorder | transport | 0.34 s | 0.26 | 2 |
| `stop` | The player is closed | hollow plastic shell, cabinet, steel catch, spring, keycap | player | transport | 0.20 s | 0.28 | 3 |
| `autostop` | The last song ends | motor, spring, hollow plastic shell, cabinet, steel catch, keycap | player | hardware | 0.36 s | 0.32 | 2 |
| `take` | A cassette on the rack is pressed | hollow plastic shell, friction | rack | hardware | 0.13 s | 0.17 | 4 |
| `load` | Sample of a new volume in the settings | hollow plastic shell, steel catch | player | hardware | 0.20 s | 0.30 | 3 |

### Video recorder

| Sound | Heard when | Made of | Object | Family | Length | Peak | Takes |
|---|---|---|---|---|---|---|---|
| `vhsOut` | The tape is taken up while the password is checked | video tape, friction | recorder | hardware | 0.27 s | 0.24 | 2 |
| `vhsIn` | The tape goes in | friction, video tape, hollow plastic shell, steel catch, motor, cabinet | recorder | hardware | 0.95 s | 0.42 | 2 |
| `thread` | The flight to the screen begins | relay, motor, steel catch, friction, cabinet | recorder | hardware | 0.86 s | 0.24 | 1 |
| `vhsBack` | Wrong password | relay, motor, friction, video tape | recorder | hardware | 0.42 s | 0.28 | 2 |
| `setAway` | The key that changes the television: the old set slides off the rack | keycap, steel catch, cabinet, friction | tv | hardware | 0.36 s | 0.30 | 2 |
| `setDown` | The other television stands on the rack | cabinet, hollow plastic shell, steel catch, friction | tv | hardware | 0.34 s | 0.34 | 2 |
| `lookup` | Find on the search machine | keycap, cabinet, steel catch, relay, friction | search | hardware | 0.34 s | 0.27 | 4 |
| `awake` | The search display wakes up | relay, steel catch, mains hum | search | controls | 0.09 s | 0.15 | 3 |
| `letter` | A letter typed into the search | keycap, relay | search | controls | 0.06 s | 0.12 | 7 |
| `wipe` | The search is cleared | friction, keycap, relay | search | controls | 0.13 s | 0.16 | 3 |
| `scan` | The search reads files while the owner types | relay, friction | search | hardware | 0.26 s | 0.10 | 4 |
| `missing` | The search found nothing | relay, cabinet, hollow plastic shell | search | hardware | 0.20 s | 0.17 | 3 |
| `found` | The search found something | relay, steel catch, hollow plastic shell | search | hardware | 0.15 s | 0.20 | 3 |
| `vhsEject` | A film is over: the television gives the tape back | relay, steel catch, motor, hollow plastic shell, friction, video tape | recorder | hardware | 0.90 s | 0.34 | 2 |

### Television

| Sound | Heard when | Made of | Object | Family | Length | Peak | Takes |
|---|---|---|---|---|---|---|---|
| `dive` | Into the screen, and the tube switches on | charge, friction, coil, relay, static, tearing static, mains hum | tv | static | 3.10 s | 0.35 | 1 |
| `dark` | Signing out: the tube switches off | relay, coil, tearing static, static, charge | tv | static | 0.80 s | 0.34 | 1 |
| `warm` | The television is switched on in the settings | relay, coil, mains hum, charge, tearing static, static | tv | static | 1.10 s | 0.34 | 1 |
| `cool` | The television is switched off in the settings | relay, coil, tearing static, charge | tv | static | 0.32 s | 0.26 | 1 |
| `mode` | Another kind of television picture in the settings | relay, mains hum, tearing static | tv | static | 0.14 s | 0.12 | 2 |
| `micro` | The picture follows the pointer or the arrow keys | tearing static | tv | static | 0.12 s | 0.06 | 8 |
| `preview` | Another kind of picture: from a folder to a photo, from a song to a text | static, tearing static, mains hum | tv | static | 0.36 s | 0.12 | 6 |
| `unsupported` | A kind of file the set has no picture for | tearing static, relay | tv | static | 0.19 s | 0.09 | 4 |
| `channel` | The two item keys of the television | static, relay, tearing static, mains hum | tv | static | 0.36 s | 0.15 | 7 |
| `signal` | A picture that took a while is found | tearing static, mains hum, relay | tv | static | 0.20 s | 0.15 | 5 |
| `seekRun` | A picture is on its way, after 0.35 seconds | static, mains hum, tearing static | tv | static | runs on | 0.06 | 1 |
| `broken` | A damaged file | mains hum, tearing static, relay | tv | static | 0.40 s | 0.16 | 5 |
| `ask` | Sign-in: the set asks for a passkey or a code | tearing static, charge, relay | tv | static | 0.30 s | 0.12 | 3 |
| `denied` | Sign-in: the red card after a wrong password | relay, tearing static, mains hum | tv | static | 0.42 s | 0.15 | 3 |
| `glitch` | The item is out of reach, the old picture stays | mains hum, static | tv | static | 0.24 s | 0.14 | 3 |
| `panel` | Raised buttons of the television | keycap, cabinet, steel catch | tv | controls | 0.12 s | 0.25 | 5 |
| `tune` | The volume knob | steel catch, hollow plastic shell | tv | controls | 0.16 s | 0.24 | 4 |
| `static` | No signal yet, on the sign-in page | static, mains hum | tv | ambience | runs on | 0.08 | 1 |

### Work on files

| Sound | Heard when | Made of | Object | Family | Length | Peak | Takes |
|---|---|---|---|---|---|---|---|
| `copyStart` | Copying: starts | hollow plastic shell, cabinet, steel catch | work | work | 0.26 s | 0.32 | 2 |
| `copyRun` | Copying: under way | motor | work | work | runs on | 0.16 | 1 |
| `copyEnd` | Copying: done | spring, hollow plastic shell, cabinet, steel catch, keycap | work | work | 0.24 s | 0.32 | 2 |
| `moveStart` | Moving: starts | friction, hollow plastic shell, cabinet, steel catch, spring | work | work | 0.24 s | 0.32 | 2 |
| `moveRun` | Moving: under way | motor | work | work | runs on | 0.16 | 1 |
| `moveEnd` | Moving: done | hollow plastic shell, cabinet, steel catch | work | work | 0.24 s | 0.36 | 2 |
| `uploadStart` | Uploading: starts | keycap, steel catch, hollow plastic shell, cabinet | work | work | 0.24 s | 0.32 | 2 |
| `uploadRun` | Uploading: under way | motor, static | work | work | runs on | 0.16 | 1 |
| `uploadEnd` | Uploading: done | steel catch, spring, hollow plastic shell, cabinet | work | work | 0.22 s | 0.30 | 2 |
| `downloadStart` | Packing and downloading: starts | hollow plastic shell, cabinet, steel catch, motor | work | work | 0.30 s | 0.30 | 2 |
| `downloadRun` | Packing and downloading: under way | motor | work | work | runs on | 0.16 | 1 |
| `downloadEnd` | Packing and downloading: done | motor, hollow plastic shell, cabinet, steel catch | work | work | 0.42 s | 0.28 | 2 |
| `compressStart` | Compressing: starts | cabinet, steel catch | work | work | 0.24 s | 0.32 | 2 |
| `compressRun` | Compressing: under way | motor, cabinet, friction | work | work | runs on | 0.16 | 1 |
| `compressEnd` | Compressing: done | cabinet, steel catch, hollow plastic shell | work | work | 0.20 s | 0.34 | 2 |
| `extractStart` | Extracting: starts | steel catch, spring, friction | work | work | 0.24 s | 0.28 | 2 |
| `extractRun` | Extracting: under way | motor, hollow plastic shell | work | work | runs on | 0.16 | 1 |
| `extractEnd` | Extracting: done | hollow plastic shell, cabinet, spring | work | work | 0.20 s | 0.30 | 2 |

### Computing terminal

| Sound | Heard when | Made of | Object | Family | Length | Peak | Takes |
|---|---|---|---|---|---|---|---|
| `diskOut` | A file becomes a disk | hollow plastic shell, friction, steel catch | pc | hardware | 0.30 s | 0.17 | 3 |
| `archiveAway` | The archive leaves | cabinet, friction, steel catch | pc | hardware | 0.42 s | 0.20 | 2 |
| `archiveBack` | The archive comes back | friction, cabinet, hollow plastic shell, steel catch | pc | hardware | 0.50 s | 0.22 | 2 |
| `pcIn` | The terminal rolls in | friction, cabinet, hollow plastic shell | pc | hardware | 0.60 s | 0.25 | 2 |
| `diskIn` | The disk goes into the drive | hollow plastic shell, friction, steel catch, spring, cabinet | pc | hardware | 0.42 s | 0.36 | 3 |
| `screenOn` | The glass lights up | relay, mains hum | pc | hardware | 0.20 s | 0.13 | 2 |
| `diskRead` | Another document is read |  | pc | hardware | 0.46 s | 0.15 | 4 |
| `diskWrite` | A document is written |  | pc | hardware | 0.40 s | 0.17 | 4 |
| `diskSaved` | It is stored | relay, steel catch, hollow plastic shell | pc | hardware | 0.16 s | 0.20 | 3 |
| `diskFailed` | It could not be stored | relay, friction, cabinet | pc | hardware | 0.42 s | 0.22 | 2 |
| `diskEject` | The disk comes out | keycap, spring, steel catch, friction | pc | hardware | 0.32 s | 0.32 | 3 |
| `pcOut` | The terminal leaves | cabinet, friction | pc | hardware | 0.42 s | 0.16 | 2 |
| `pcKey` | Eject and Expand | keycap, cabinet | pc | hardware | 0.11 s | 0.24 | 5 |

### Microfiche reader

| Sound | Heard when | Made of | Object | Family | Length | Peak | Takes |
|---|---|---|---|---|---|---|---|
| `ficheOut` | A PDF becomes a film | friction, hollow plastic shell | fiche | hardware | 0.36 s | 0.16 | 2 |
| `readerIn` | The reader comes up | friction, cabinet, steel catch | fiche | hardware | 0.66 s | 0.27 | 2 |
| `ficheIn` | The film lies in the tray | friction, hollow plastic shell, steel catch, coil | fiche | hardware | 0.34 s | 0.26 | 3 |
| `ficheNext` | Next page |  | fiche | hardware | 0.36 s | 0.17 | 4 |
| `fichePrevious` | Previous page |  | fiche | hardware | 0.36 s | 0.17 | 4 |
| `ficheChange` | Another film | coil, friction, hollow plastic shell | fiche | hardware | 0.50 s | 0.24 | 3 |
| `ficheBack` | The film leaves the tray | coil, friction | fiche | hardware | 0.36 s | 0.16 | 2 |
| `readerOut` | The reader leaves | cabinet, friction | fiche | hardware | 0.46 s | 0.14 | 2 |

### Printer

| Sound | Heard when | Made of | Object | Family | Length | Peak | Takes |
|---|---|---|---|---|---|---|---|
| `printerIn` | The printer comes up | friction, cabinet, hollow plastic shell, steel catch | printer | hardware | 0.62 s | 0.27 | 2 |
| `printRun` | A document is printed | relay, static, motor, steel catch, friction | printer | hardware | 0.95 s | 0.20 | 3 |
| `paperTear` | The paper is torn off | friction, hollow plastic shell | printer | hardware | 0.36 s | 0.20 | 3 |
| `printerOut` | The printer leaves | cabinet, friction | printer | hardware | 0.46 s | 0.14 | 2 |

### Slide viewer

| Sound | Heard when | Made of | Object | Family | Length | Peak | Takes |
|---|---|---|---|---|---|---|---|
| `slideOut` | A picture becomes a slide | hollow plastic shell, friction, keycap | slides | hardware | 0.42 s | 0.17 | 3 |
| `viewerIn` | The viewer is pushed in | friction, cabinet, hollow plastic shell | slides | hardware | 0.58 s | 0.24 | 2 |
| `slideIn` | The slide goes into the slot | hollow plastic shell, friction, spring, steel catch, cabinet | slides | hardware | 0.34 s | 0.36 | 3 |
| `lampOn` | The lamp comes on | relay, steel catch, mains hum | slides | hardware | 0.12 s | 0.20 | 3 |
| `lampOff` | The lamp goes off | relay, hollow plastic shell | slides | hardware | 0.10 s | 0.12 | 2 |
| `slideNext` | Next picture |  | slides | hardware | 0.44 s | 0.27 | 4 |
| `slidePrevious` | Previous picture |  | slides | hardware | 0.44 s | 0.27 | 4 |
| `slideEject` | The slide comes out | steel catch, spring, friction, hollow plastic shell | slides | hardware | 0.30 s | 0.28 | 2 |
| `viewerOut` | The viewer leaves | cabinet, friction | slides | hardware | 0.42 s | 0.13 | 2 |

### Trash and stopping

| Sound | Heard when | Made of | Object | Family | Length | Peak | Takes |
|---|---|---|---|---|---|---|---|
| `trash` | Moved to the trash, deleted | steel catch, spring, friction, hollow plastic shell | alerts | alerts | 0.24 s | 0.27 | 3 |
| `restore` | Undo | hollow plastic shell, steel catch | alerts | alerts | 0.20 s | 0.27 | 2 |
| `cancel` | Stop work | hollow plastic shell, cabinet, steel catch, motor, spring | work | work | 0.24 s | 0.30 | 2 |

## Names of the specification

| Name | Sound | Event, or why there is none |
|---|---|---|
| `crt.static.micro` | `micro` | Pointing at, or stepping to, another file of the same kind |
| `crt.static.channel` | `channel` | Previous and next item on the television |
| `crt.static.content` | `preview` | The kind of the shown item changes |
| `crt.static.startup` | `warm` | Switched on in the settings |
| `crt.static.shutdown` | `cool` | Switched off in the settings |
| `crt.static.tuning` | `seekRun` | A preview takes longer than 0.35 seconds. Fades after four seconds |
| `crt.static.lock` | `signal` | That preview arrives |
| `crt.static.no_signal` | `static` | Sign-in page. Off unless switched on in the settings |
| `crt.static.interrupted` | `glitch` | The item is out of reach, or the connection is gone |
| `crt.static.corrupted` | `broken` | A picture or video that can't be decoded |
| `crt.static.unsupported` | `unsupported` | A kind of file without a preview |
| `crt.static.auth_in` | `dive` | Signed in, the page flies into the screen |
| `crt.static.auth_step` | `ask` | Passkey or code wanted |
| `crt.static.auth_denied` | `denied` | Wrong password, the red card |
| `crt.static.auth_out` | `dark` | Signed out |
| `crt.static.mode` | `mode` | Moving, still or clean picture |
| `crt.static.refresh` | none | The television has no control for it |
| `vcr.release` | `vhsOut` | The tape leaves the pile while the password is checked |
| `vcr.insert` | `vhsIn` | Signing in, and opening a video. Approach, friction, seating, flap and lock |
| `vcr.thread` | `thread` | Signing in, and opening a video. The tape is threaded while the page flies to the screen |
| `vcr.reject` | `vhsBack` | Wrong password |
| `vcr.eject` | `vhsEject` | A film is closed and its tape comes out. Signing out has none, because no tape comes out there |
| `terminal.disk_extract` | `diskOut` | A text is opened and its disk comes out of its row |
| `terminal.disk_materialize` | `diskOut` | Its last part, the rattle of the shutter |
| `terminal.archive_depart` | `archiveAway` | The archive rolls away to the right |
| `terminal.device_arrive` | `pcIn` | The computing terminal rolls into its place |
| `terminal.device_settle` | `pcIn` | Its last part |
| `terminal.disk_align` | `diskIn` | Its first contact |
| `terminal.disk_insert` | `diskIn` | Friction in the slot, and the shutter that is pushed open |
| `terminal.disk_lock` | `diskIn` | The spring and the spindle |
| `terminal.display_on` | `screenOn` | The glass lights up |
| `terminal.disk_read` | `diskRead` | One more document is read |
| `terminal.disk_write` | `diskWrite` | Save is pressed |
| `terminal.save_success` | `diskSaved` | The server has stored the text |
| `terminal.save_failed` | `diskFailed` | It has not |
| `terminal.disk_eject` | `diskEject` | Eject is pressed |
| `terminal.control_press` | `pcKey` | Eject and Expand |
| `terminal.device_depart` | `pcOut` | The computing terminal leaves, before the archive comes back |
| `optical.slide_extract` | `slideOut` | A picture is opened and its slide comes out of its row |
| `optical.slide_materialize` | `slideOut` | Part of it, 0.2 seconds in |
| `optical.viewer_arrive` | `viewerIn` | The viewer is pushed in from the right |
| `optical.viewer_settle` | `viewerIn` | Its last part |
| `optical.slide_align` | `slideIn` | Its first contact |
| `optical.slide_insert` | `slideIn` | Friction in the slot |
| `optical.slide_lock` | `slideIn` | The spring and the catch |
| `optical.backlight_on` | `lampOn` | The picture is there and lit |
| `optical.backlight_off` | `lampOff` | Eject is pressed |
| `optical.slide_next` | `slideNext` | Next picture. Has the press in it |
| `optical.slide_previous` | `slidePrevious` | Previous picture |
| `optical.slide_eject` | `slideEject` | The slide comes out of the slot |
| `optical.control_press` | `panel` | The other keys of the viewer. The key of the television fits |
| `optical.viewer_depart` | `viewerOut` | The viewer leaves to the right |
| `walkman.control.previous` | `walkey` | The scene that follows has the release and the engagement |
| `walkman.control.next` | `walkey` | The same |
| `walkman.control.rewind` | `rewind` | Back 10 seconds |
| `walkman.control.forward` | `wind` | Forward 10 seconds |
| `walkman.control.play` | `resume` | Play |
| `walkman.control.pause` | `pause` | Pause |
| `walkman.control.speed` | `detent` | Speed |
| `walkman.control.mute` | `mute` | Mute |
| `walkman.control.unmute` | `unmute` | Sound on again |
| `walkman.control.seek` | `spot` | The position slider is let go |
| `walkman.control.volume` | `turn` | Each twentieth of the volume slider |
| `walkman.control.minimize` | `stow` | Put aside. Has the press in it |
| `walkman.control.restore` | `fetch` | Back from the side |
| `walkman.control.close` | `stop` | Closed |
| `walkman.motor` | none | Nothing runs on under music |
| `walkman.headphones` | none | The player has none |
| `cassette.release` | `latch` | The door opens, the old cassette slides off the hubs |
| `cassette.approach` | none | It is in the air |
| `cassette.insert` | `dock` | Friction along the bay, then contact |
| `cassette.lock` | `door` | The door of the player falls shut. It is there and it moves |
| `cassette.engage` | `roll` | The play key goes down and the reels start |
| `cassette.end` | `autostop` | The last song is over |
| `rack.pickup` | `pull` | A cassette slides out under the pointer |
| `rack.return` | `push` | And back |
| `rack.open` | `take` | Pressed, the file opens |
| `rack.select` | `take` | The same press. Nothing can be selected without opening it |
| `rack.add` | `rackSeat` | Pinned |
| `rack.seat` | `rackSeat` | The same moment |
| `rack.remove` | `push` | Unpinned |
| `rack.scroll` | `slot` | One edge for each slot |
| `rack.reorder` | none | Only the history does that, by itself |
| `charm.appear` | `charmIn` | Strap, ring, chain and pendant, in one sound |
| `charm.strap` | `charmIn` | Part of it |
| `charm.ring` | `charmIn` | Part of it |
| `charm.chain` | `charmIn` | Part of it |
| `charm.pendant` | `charmIn` | Part of it |
| `charm.drop` | `charmSwing` | It falls into its swing |
| `charm.swing` | `charmSwing` | A contact at each turn |
| `charm.settle` | `charmSwing` | Weaker each time, then silence |
| `charm.press` | `charm` | Pressed |
| `charm.pull` | `charm` | The strap gives under the press |
| `charm.retract` | none | It is gone at once |
| `charm.disappear` | none | The same |
