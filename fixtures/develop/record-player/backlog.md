# Backlog

## Inbox
- **T18** `ux` Check close-up view CPU cost
  The close-up view costs about 31% CPU while playing in the signed build (top view 19%). It is worth a look against the rule to keep the CPU low (2026-12-08 checks).
  Done when: the close-up view's CPU while playing is measured again and either lowered or accepted by Amit.
- **T19** `bug` Check tonearm drop near record edge
  In the side view with the deck stopped, one tonearm drop just inside the record's edge sent the arm home instead of playing; a drop further in worked. It may be a drop landing between the edge and the lead-in, and it was not repeated (2026-12-08).
  Done when: a drop just inside the record's edge in the side view plays, or the cause is found.
- **T20** `ux` Speed up first catalog track start
  A catalog track picked from the list took about 4 seconds to start sounding (Paranoid Android, normal Wi-Fi), and no criterion covers it (2026-12-08).
  Done when: a criterion for the start time is written in `docs/prd.md` and a picked track meets it.

## Open items

### M1 v1
Goal: A user can pick an album from Apple Music, watch it drop onto a 3D turntable, and play it by dragging the tonearm or pressing buttons.
- **T2** `bug` Fix playback over iPhone hotspot
  (was P1) Playback pauses and skips over an iPhone hotspot: macOS reports it as "expensive, constrained" and Apple's player service picks the `pach` stream that fails to decode (decisions 53 and 54). It is an edge case, tested last (Amit); making the Music app play is the last resort.
  Done when: an album plays through on an iPhone hotspot with no pause or skip.
  Question: Is the iPhone's own Data Mode the cause?
- **T3** `ux` Speed up first cover fetch
  (was P3) The first cover of a newly picked record is fetched over the network and may take longer than the 1-second limit (criterion 21) on a slow connection.
  Done when: the first cover of a newly picked record shows within 1 second on a slow connection.
- **T4** `feat` Tell signed out from no subscription
  (was O1) Tell "not signed in" from "no subscription", which is marked ASSUMPTION in the code. It needs a second macOS user with no Apple ID and an Apple ID without a subscription; if they cannot be told apart, onboarding steps 2 and 3 merge.
  Done when: the two states show their own message when tried with a user with no Apple ID and an Apple ID without a subscription.
  Question: Can you give a second macOS user with no Apple ID and an Apple ID without a subscription to test with?
- **T5** `feat` Add lighting presets for Look & Feel
  (was L1) Lighting presets are Look & Feel step 2.
  Done when: a lighting preset can be picked in the Look & Feel panel and changes the lighting of the deck.
- **T6** `feat` Add Arctic White and Walnut themes
  (was L2) Arctic White and Walnut themes are Look & Feel step 3.
  Done when: both themes can be picked in the Look & Feel panel and restyle the deck.
- **T7** `chore` Check Browse screen with real pointer
  (was V1) Have Amit hear a catalog album play. On 2026-12-08 with a real pointer on the signed build, the library panel slid in, picking OK Computer ran the record change, and picking track 2 played from that song.
  Done when: Amit has heard a catalog album play from the Browse screen.
  Question: Did you hear a catalog album play from the Browse screen?
- **T8** `chore` Check search speed and failure messages
  (was V2) Check the offline and no-subscription messages on a real failure. Search speed passed on 2026-12-08: "OK Computer" listed catalog results within 1.5 seconds of Return (limit 2 seconds).
  Done when: the offline and no-subscription messages have each been seen on a real failure.
- **T9** `chore` Try onboarding push animation
  (was V4) Try the onboarding push animation after the last step ticks.
  Done when: the push animation has been run and seen after the last step ticks.
- **T10** `chore` Check Look & Feel panel interactions
  (was V5) Have Amit judge how the 0.6 second theme fade feels in motion, and check Reduce Motion. On 2026-12-08 with a real pointer and keys: `L` opens and closes the panel, the theme and camera cards work, the shortcuts switch, and a frame 0.25 seconds into the fade shows it mid-way.
  Done when: Amit has judged the theme fade in motion and Reduce Motion has been checked.
  Question: How does the 0.6 second theme fade feel in motion?
- **T11** `chore` Check network notices on real stall
  (was V6) Check the network notices on a real stall mid-song (how MusicKit reports it), with the cable pulled or Wi-Fi turned off live, and the motion between notices.
  Done when: a real stall mid-song has been run and the notices and their motion have been seen.
- **T12** `chore` Check deck buttons, tonearm drag and GPU
  (was V7) Check the GPU load. One at-rest reading of about 27% CPU could not be repeated in a 40-second soak or 15 other launches. On 2026-12-08 with a real pointer on the signed build, the start/stop button started and stopped the deck, and dragging the tonearm in the top view moved it with the pointer and sought on drop.
  Done when: the GPU load has been checked at rest and while playing and the result is written down.
- **T13** `chore` Check media keys and camera views
  (was V8) Not checked before Amit's M1 hands-on check: the media keys; the tonearm drag in the tonearm view and between the panels (side view checked 2026-12-08); how the camera glide and following camera feel in motion; 60 fps with the blur on, during a label swap and during a record change; the record change motion and the fading record's shadow; VoiceOver and Reduce Motion; and the lighting in the running app (60 fps with five shadowed lamps, the tonearm blur, the creeping dots in motion).
  Done when: each of these has been run and seen to work, or has a new item for what failed.
  Question: Do the camera glide, the following camera and the record change feel right in motion?
- **T14** `chore` Check M4 camera views and deck
  (was M4) Camera views and a model-ready deck are built and wait for Amit's check.
  Done when: Amit has checked criteria 18 and 19 in `docs/prd.md`.
  Question: Do the camera views and the deck pass your check?
- **T15** `chore` Check M5 HUD and artwork
  (was M5) The HUD and song artwork are built and wait for Amit's check.
  Done when: Amit has checked criteria 10, 20 and 21 in `docs/prd.md`.
  Question: Do the HUD and the song artwork pass your check?
- **T16** `chore` Check M7 record change and states
  (was M7) The record change, the empty platter and restoring the last record are built and wait for Amit's check.
  Done when: Amit has checked criteria 12 and 17 in `docs/prd.md`.
  Question: Do the record change and the states pass your check?
- **T17** `chore` Send friends' build to a friend
  (was M8) The notarized DMG script works. The friends' build waits for a friend to send the first build to.
  Done when: a friend has installed the build and played an album (criterion 15).
  Question: Which friend gets the first build?

## Parked
- **T21** `chore` Release from GitHub Actions
  Build, sign, notarize and publish on a tag push, like Monocle. It is kept local for now (2026-12-07): CI would need an App Store Connect key with the Admin role, since the Developer ID key is cloud-held (decision 46). It is worth it once releases are frequent or ship from another Mac.
  Done when: a tag push builds, signs, notarizes and publishes the DMG.
- **T22** `feat` Add crash and error reporting
  For the friends' build. Amit said "later" on 2026-12-01 (proposed: Sentry free plan; needs his account and DSN).
  Done when: a crash in the friends' build shows up in the reporting service.
- **T23** `feat` Add a control to switch decks
  Left for Later in `docs/prd.md`; model switching waits for Amit's list of models.
  Done when: the user can switch between decks in the running app.
- **T24** `chore` Trim the mirrored copy
  The mirrored copy still holds the whole deck, which costs little with 42 meshes. Trimming it to the plinth and feet would break reflections at low camera angles.
  Done when: the mirrored copy holds only the plinth and feet and low-angle reflections still look right.
