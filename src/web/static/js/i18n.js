import { $$ } from './utils.js';

/* =====================================================================
   ALL TEXT SHOWN ON SCREEN
   data-t="group.key" (HTML) and T('group.key', {vars}) (JS) read from here.
   ===================================================================== */
export const TEXT = {
  app: { loading: 'Loading your practice…', name: 'Voxora', tagline: 'Read your script aloud. See exactly where to improve.' },
  busy: { saving: 'Saving…', writesWaiting: 'Saving… {n} more waiting', sending: 'Sending the code…', deleting: 'Deleting…', loading: 'Loading…', signingIn: 'Logging in…', signingUp: 'Creating your account…', verifying: 'Checking the code…' },
  common: { skip: 'Skip to content', copyMessage: 'Copy message', copied: 'Copied', back: 'Back', cancel: 'Cancel', save: 'Save', saveChanges: 'Save changes', done: 'Done', close: 'Close', play: 'Play', pause: 'Pause', delete: 'Delete', na: 'N/A' },
  /* Same slugs and labels as CATEGORY_SLUG_MAP (src/text_processing/contracts.py) and data/templates/<slug>/ */
  topics: { cinematography: 'Cinematography', gender_studies: 'Gender Studies', information_technology: 'Information Technology', learning_experiences: 'Learning Experiences', sports: 'Sports', wildlife: 'Wildlife' },
  nav: { label: 'Main', open: 'Menu', exitHint: 'Press Back again to exit', home: 'Home', script: 'Script', practice: 'Practice', schedule: 'Schedule' },
  top: { login: 'Log in', signup: 'Sign up', profile: 'Profile', guide: 'Guide', settings: 'Settings', survey: 'Survey', logout: 'Log out' },

  landing: {
    title: 'Read your script aloud. See exactly where to improve.',
    lead: 'Prepare a script, record yourself, and get a marked-up transcript with your pace, pauses and pitch.',
    cta: 'Create account', login: 'Log in',
    note: 'Free to try. You decide when recording is allowed.',
    sWpm: 'words per minute', sPauses: 'hesitation pauses', sPitch: 'pitch range',
    sampleCap: 'Red = a word that did not match. Yellow = a close match. Struck through = a word that was skipped.',
    h1n: 'Step 1', h1t: 'Prepare', h1d: 'Generate a script from your topic or a text file, or paste your own.',
    h2n: 'Step 2', h2t: 'Record', h2d: 'Read it aloud into your microphone, or upload an audio file.',
    h3n: 'Report', h3t: 'Review your report', h3d: 'See your report right after Evaluate and practice what stands out.'
  },

  auth: {
    otpTitle: 'Check your email', otpSent: 'We sent a {n}-digit code to {email}.', otpSentLogin: 'Confirm your email first. We sent a {n}-digit code to {email}.',
    otpLabel: 'Verification code', otpVerify: 'Verify email', otpResend: 'Resend code', otpResendIn: 'Resend code in {t}', otpResending: 'Sending…', otpResent: 'We sent a new code.', otpChangeEmail: 'Wrong email? Change it', otpBackLogin: 'Back to Log in', otpSpam: 'Not received? Check your spam folder.',
    otpExpiry: 'If you do not confirm, this account is deleted {n} minutes after the last code we sent.',
    errOtpFormat: 'Enter the {n}-digit code from the email.', errOtpInvalid: "That code doesn't match. Use the latest email, or send a new code.", errOtpExpired: 'This code has expired. Send a new one.', errRateLimited: 'Too many tries. Wait a moment, then try again.',
    hintVerified: 'Email verified. Log in to continue.', hintVerifiedOldPassword: 'Email verified, but your new password could not be saved. Log in with the password you set first.', okVerified: 'Email verified.',
    tabLogin: 'Log in', tabSignup: 'Sign up', btnLogin: 'Log in', btnSignup: 'Create account',
    username: 'Email', password: 'Password', show: 'Show', hide: 'Hide',
    errEmpty: 'Enter your email and a password.', errEmail: 'Enter a valid email address.',
    errWeak: 'Use a password with at least 8 characters.', errTooLong: 'Use a password with at most {max} characters.', errLogin: 'Wrong email or password.',
    errServer: 'Could not reach the account service. Please try again.',
    expired: 'Your session has ended. Please log in again.',
    okSignup: 'Account created. Please log in.', okLogin: 'Signed in.',
    consentLabel: 'I agree that the app records my voice to analyse my speaking. Recording is required to use the app.',
    consentNote: 'You cannot create an account without agreeing to recording.', errConsent: 'Tick the recording box to create an account.',
    errTaken: 'An account with this email already exists. Log in instead.', password2: 'Repeat password', errMismatch: 'The two passwords do not match.', errRepeat: 'Repeat your password.', hintSignedUp: 'Account created. Log in to continue.',
    pwRulesTitle: 'Password requirements', pwRuleLen: '{min}–{max} characters', pwRuleMatch: 'Matches repeated password'
  },

  home: {
    guideHint: 'Click here', guideHintHover: 'Click here to see the Guide',
    greetMorning: 'Good morning, {name}', greetAfternoon: 'Good afternoon, {name}', greetEvening: 'Good evening, {name}',
    summaryNew: '0 sessions this week · latest score 0',
    summaryWeek: '{n} sessions this week · latest score {score}', summaryWeekOne: '1 session this week · latest score {score}', summaryIdle: 'No practice this week yet · latest score {score}',
    ctaFirst: 'Practice', ctaFocus: 'Practice', ctaScript: 'Create a script',
    more: 'Your progress and history', moreNew: 'Your progress will appear below',
    later: 'Your charts and practice history will appear here after your first practice.',
    progressTitle: 'Your progress',
    latestTitle: 'Latest score',
    deltaUp: '{d} points vs your previous 3 sessions', deltaDown: '{d} points vs your previous 3 sessions', deltaFlat: 'No change vs your previous 3 sessions',
    deltaNeed: 'Progress appears after 6 scored sessions ({n} so far).',
    openReport: 'Open latest report',
    emptyT: 'No practice sessions yet', emptyD: 'Your score, pace and pitch charts will appear here after your first practice.',
  },

  weekly: {
        periodWeek: '{from} – {to} · last week', periodRecent: 'Based on your last {n} sessions, up to {to}', periodRecentOne: 'Based on your last session, up to {to}',
    average: 'average score', change: '{d} since the last report', flat: 'Same as the last report',
    barsTitle: 'Scores by part', barsNow: 'This report', barsPrev: 'Last report', barsPrevAria: 'last report {v}',
    wentWell: 'Went well:', needsWork: 'Needs work:', practiceNext: 'Practice next',
    planLine: '{n} sessions at {time}, {len} min each', planNone: 'No free day left this week: your Schedule is full.',
    planOver: 'These days have passed.', add: 'Add to Schedule', added: 'Added to your Schedule.',
    addedOne: '1 session added to your Schedule.', addedMany: '{n} sessions added to your Schedule.',
    addErr: 'Some sessions could not be added. Try again.', addLimit: 'Your Schedule is full, so some sessions were not added.',
  },

  reportCard: {
    title: 'Report', pick: 'Report type', kindWeekly: 'Last week', kindMonthly: 'Last month', kindOverview: 'All time',
    periodMonth: '{month} · last month', periodAll: '{from} – {to} · all your sessions',
    trendTitle: 'Trend', trendAria: '{name} by day', axisDay: 'Day', axisPick: 'Score shown in the trend', overall: 'Overall score',
    planTitle: 'Recommended plan', practice: 'Practice now',
    empty: { weekly: 'Your first weekly report comes on Monday, after a week with practice.', monthly: 'Your first monthly report comes when a month with practice ends.', overview: 'Your overview report comes at the end of the month, after your first practice.' },
    loadErr: 'The report could not be loaded.', linkGone: 'That report is no longer available.'
  },

  script: {
    title: 'Generate Script', sub: 'Choose a topic, describe your event or attach a Markdown (.md) or text (.txt) file. You get an English script you can practice with.',
    feedLabel: 'Conversation', topic: 'Category', duration: 'Duration', attach: 'Attach a Markdown or text file', inputLabel: 'Describe your event or paste material',
    placeholder: 'Describe your event, or paste some material...', send: 'Send', fold: 'Make the text box smaller', unfold: 'Show more of your text',
    hint: 'The assistant can make mistakes. Read the script and check names, facts and figures before you practice.',
    fileHint: 'Markdown (.md) or Text (.txt), up to 2 MB / 15,000 words.',
    assistant: 'Assistant',
    newChat: 'New chat', newChatAria: 'Start a new chat. The current conversation is cleared.',
    errSession: 'This chat has expired, so a new one was started. Please send your request again.',
    errRate: 'Too many requests right now. Please wait a moment and try again.',
    errModeration: 'The safety check is not available right now, so no script was written. Please try again in a few minutes.',
    errGeneric: 'Something went wrong while writing your script. Please try again.',
    errChat: 'Something went wrong. Please try again.',
    errRateCooldown: 'You can regenerate again in {wait}.',
    errRateRegen: 'You have reached the Regenerate limit for now. Try again in {wait}.',
    errRateGenerate: 'You have written many scripts in a short time. Try again in {wait}.',
    errRateBusy: 'A script is still being written. Try again in {wait}.',
    errRateWait: 'Too many requests right now. Try again in {wait}.',
    regenWaitHint: 'Regenerate is back in {wait}. You can keep typing your changes.',
    generateWaitHint: 'Generate Script is available again in {wait}.',
    regenRefuseEmpty: 'I cannot regenerate without any instructions yet. Tell me what to adjust (for example: **tone**, **length**, **examples**, or **structure**) or attach a reference file.',
    regenRefuseNoRequest: 'I did not catch a specific change request in that message. Please describe what you want updated (such as **shorter opening**, **more data**, or **warmer tone**) or attach a file before regenerating.',
    regenRefuseTooLongWords: 'That regeneration request is over the **{max}-word** limit. Please shorten your instructions and try again.',
    regenRefuseTooLongChars: 'That regeneration request is over the **{max}-character** limit. Please shorten your instructions and try again.',
    regenRefuseQuota: 'You have reached the **Regenerate** limit for this time window. Please review your current draft and try again in **{wait}**.',
    regenRefuseGenerateQuota: 'You have generated several scripts in a short period. Please wait **{wait}** before generating or regenerating another script.',
    regenRefuseBusy: 'I am still writing a script for you right now. Please wait **{wait}** for it to finish before regenerating.',
    regenCooldownReplies: [
      'Hold on a moment — I just regenerated your script. Please wait **{wait}** before requesting another version.',
      'Give me a quick breather! You can regenerate again in **{wait}**, and feel free to refine your notes meanwhile.',
      'Not quite yet — there is a short cooldown between regenerations. Please try again in **{wait}**.',
      'Slow down a bit! Take **{wait}** to review the latest draft, then press Regenerate again.',
      'Regenerate is cooling down for **{wait}**. Use this pause to jot down the exact tweaks you want next.',
      'One moment please — to keep quality steady, please wait **{wait}** before we write the next revision.',
      'Almost ready! Your next regeneration unlocks in **{wait}**.',
      'I need **{wait}** before running another regeneration. You can keep editing your feedback in the box until then.',
      'Pause for **{wait}** — you just triggered a regeneration. I will be ready to rewrite again right after.',
      'Regeneration is temporarily on cooldown. Check back in **{wait}** to craft a fresh version.',
      'Easy there! Let the previous draft settle for **{wait}**, then hit Regenerate again.',
      'Just **{wait}** left on the regeneration timer. Feel free to add any extra details while you wait.',
      'To prevent rapid repeat requests, Regenerate pauses briefly between runs. Please try again in **{wait}**.',
      'Almost there — give it **{wait}** more and I will happily write the next revision for you.',
      'Regenerate is resting for **{wait}**. Review the current draft and send your changes once the timer finishes.',
    ],
    greeting: 'Hi {name}. Pick a topic, then tell me about your event or attach a Markdown or text file with the key points.',
    errFile: 'That file cannot be used. Attach a Markdown or text file.',
    errFileType: 'Only .md and .txt files can be attached.',
    errFileBig: 'That file is too large. .md and .txt files can be up to 2 MB.',
    errFileSmall: 'That file is empty or too small to use.',
    errFileEncoding: 'That text file is not valid UTF-8. Save it as UTF-8 and try again.',
    errFileWords: 'That text file is too long (over 15,000 words). Use a shorter file.',
    errFileNoText: 'That file has no readable text.',
    errLong: 'The text is longer than {max} words. Shorten it and send again.',
    errLongChars: 'The text is longer than {max} characters. Shorten it and send again.',
    errGibberish: 'Your message looks like random or repeated characters. Please enter a clear topic, details, or instructions.',
    errCategoryMismatch: 'Your topic and material appear to be about **{suggested}** rather than **{selected}**. Start a **New chat** and choose the matching category.',
    errCategoryMismatchGeneric: 'Your topic and material appear to belong to a different category. Start a **New chat** and choose the matching category.',
    startNewChatCat: 'Start New chat with {suggested}',
    startNewChatPlain: 'Start New chat',
    extracting: 'Reading your material and checking it is safe to use...',
    generating: 'Writing your script...', regenerating: 'Writing another version...',
    scriptHeader: 'Script · {title}',
    viewNow: 'View now', viewAria: 'View script: {title}', words: 'words', min: 'min', readerLabel: 'Script text', hasNotes: 'Has notes. Open to read.',
    practice: 'Practice with this script', copy: 'Copy text', download: 'Download', regenerate: 'Regenerate',
    copied: 'Script copied.', copyFail: 'Copy is not available in this browser.', downloadName: 'script.txt',
    citeNone: 'No source document or detailed chat notes attached, so this script has no citations.',
    citeAllOk: 'Citations show the attached document section or chat note supporting each sentence.',
    citeAria: 'View citation sources ({label})',
    citeJumpHint: 'Click to jump to this message in chat',
    citeNoJump: 'Original chat message is not in this feed.',
    page: 'p. {n}',
    uncited: 'uncited', uncitedHelp: 'Sentences without a citation pill use general knowledge or transitions rather than a specific passage from your attached document or chat notes.',
    checking: 'Checking your request against the content rules...',
    blockedTag: 'Blocked by content rules',
    blockedTitle: 'Cannot generate script based on regulations.',
    blockedHarm: 'Your request was blocked by our safety check, so no script was written.',
    blockedNext: 'Edit your message or material to remove anything unsafe, then send it again.',
    pickTopic: 'Pick the topic that fits best, or write freely without a template.', noTopics: 'No template matched. You can write freely without a template.',
    writeFreely: 'No suitable topic? Write freely', generate: 'Generate Script',
    generateNow: 'Generate now if you do not want to provide more information',
    thinking: 'Working on it...',
    etaRemaining: 'About ~{s}s remaining',
    steps: {
      validating_input: 'Checking input limits',
      extracting: 'Reading attached material',
      moderating: 'Checking content safety',
      matching_templates: 'Matching speech templates',
      analyzing_slots: 'Reviewing topic structure',
      updating_context: 'Updating conversation context',
      compacting_context: 'Compacting earlier chat notes',
      analyzing_with_llm: 'Preparing coach response',
      generating: 'Drafting speech sections',
      validating_output: 'Finalising script'
    },
    sessionFiles: 'Files used in this chat', placeholderRegen: 'Type what to change, then press Regenerate',
    regenHint: 'Attach a file to add material. To change the topic, start a New chat.',
    tryAgain: 'Try again'
  },
  safety: { titleFlagged: 'the script name', more: 'and {n} more', marksHint: 'The blocked sentences are underlined in your text. Edit them and save again.', title: 'This material cannot be used', msg: 'It contains inappropriate or restricted language. Edit your text and try again.', ack: 'Edit my text' },

  check: { kindUnsafe: 'Possibly unsafe content' },
  guide: { historyDescription: 'Every session is kept here. Open its report again, or delete it.' },
  practice: {
    returnPrepareDisabled: { recording: 'Stop recording before returning to prepare.', evaluating: 'Wait for evaluation to finish before returning to prepare.', locked: 'This scheduled practice keeps its script locked.' },
    title: 'Practice', sub: 'Get your text, read it aloud, then record or upload your audio.', stepsLabel: 'Progress',
    step1: 'Prepare', step2: 'Record', returnPrepare: 'Return to prepare',
    tabsLabel: 'Text to read', tabMine: 'My script', tabSample: 'Sample', tabOwn: 'Write my own',
    sheetLabel: 'Text to read aloud',
    makeScript: 'Generate a script',
    emptySampleT: 'No sample chosen yet.', sampleBtn: 'Show a sample', sampleAnother: 'Show another sample',
    emptyOwnT: 'Type your text in the box, then choose Use this script.',
    ownLabel: 'Your text', ownCounter: '{n} / {max} words', errOwnMax: 'Keep the text to {max} words or fewer.', errOwnEmpty: 'Type some text first.',
    fromScript: 'From Script · {title}', sampleTitle: 'Sample · {title}', ownTitle: 'Your own text',
    words: '{n} words · about {t} at a steady pace', readTime: 'about {t} at a steady pace',
    voiceTitle: 'Your voice', tabRec: 'Record', tabUp: 'Upload',
    useScript: 'Use this script',
    followWpmLabel: 'Highlight speed (follow-along only, not scored)', followWpmVal: '{n} words per minute', followWpmShort: '{n} wpm',
    start: 'Start recording', stop: 'Stop recording', pause: 'Pause', resume: 'Resume', recControls: 'Recording controls', pausedNote: 'Paused. Press Resume to go on with the same recording.', discard: 'Discard',
    recording: 'Recording...',
    recordingFollow: 'Recording... Read the text aloud. The highlight follows along.',
    dropText: 'Choose an audio file (mp3, wav, webm, m4a)', errAudio: 'That is not an audio file.',
    micDenied: 'Microphone access was blocked. Allow it in your browser, or upload an audio file instead.',
    micNodevice: 'No usable microphone was found. Upload an audio file instead.',
    micUnsupported: 'This browser cannot record audio here. Upload an audio file instead.',
    noAudio: 'No audio yet.',
    audioReady: 'Recording ready ({time}).', fileReady: 'File ready: {name}',
    evaluate: 'Evaluate', hintNoText: 'Choose the text to read first.', hintNoOwn: 'Type your text first.', hintNoAudio: 'Record or upload your audio.',
    stepBackT: 'Go back and discard this audio?', stepBackD: 'Your recording belongs to the current text, so it will be removed. You can record again.',
    discardT: 'Discard this audio?', discardD: 'The recording will be removed. You can record again.', discardOk: 'Discard audio'
  },

  /* Script Reader / Draft Canvas: inline split-pane review, edit in place, and quick actions */
  reader: {
    more: 'More actions', editSaved: 'Changes kept in this chat.',
    openDraft: 'Open draft', hideDraft: 'Hide draft panel',
    kindDraft: 'Draft', kindSaved: 'Saved script',
    updating: 'Writing a new version...',
    viewing: 'Viewing', openCard: 'Open',
    practiceShort: 'Practice',
    resizeAria: 'Resize chat and draft panels',
    unsavedTitle: 'Your edits are not saved', unsavedMsg: 'This uses the script as it was before your edits. Save your edits first to use the new version.',
    useLast: 'Use the last saved version'
  },

  /* Background writes (sync.js): the screen changes at once, the server catches up */
  sync: {
    conflictTitle: 'Changed somewhere else', conflictMsg: '{what} was changed in another tab or device while you edited it. Which version do you want to keep?',
    keepMine: 'Keep mine', keepTheirs: 'Keep the other one',
    undone: 'Could not save your change, so it was undone.', theirsKept: 'Kept the other version.',
    whatScript: 'This script', whatProfile: 'Your profile', whatSettings: 'Your settings'
  },

  /* Saved Scripts: the user's own list on Practice (My script) and in Script Studio (Show my scripts) */
  saved: {
    showList: 'Show my scripts',
    title: 'My scripts', count: '{n} / {max}', countLong: '{n} / {max} scripts saved', words: '{n} words', showMine: 'Show my scripts',
    empty: 'No saved scripts yet. Save a script in Script, or write your own and save it.',
    pickOne: 'No script chosen yet. Choose one of your scripts to see its text here.', notSaved: 'Not saved',
    saveScript: 'Save script', saveTitle: 'Save script', nameLabel: 'Script name', errNameEmpty: 'Enter a name for the script.',
    saved: 'Saved as "{title}".',
    nameCount: '{n} / {max} characters', foldList: 'Hide the script list', unfoldList: 'Show the script list',
    backToday: 'Back to today',
  edit: 'Edit', editTitle: 'Edit script', editAria: 'Edit {title}', bodyLabel: 'Script text', errBodyEmpty: 'The script text cannot be empty.', edited: 'Script updated.',
    deleteAria: 'Delete {title}', deleteTitle: 'Delete this script?', deleteMsg: '"{title}" will be removed from your list. Reports of sessions you practiced with it stay.',
    deleted: 'Script deleted.',
    dupBodyT: 'This script is already saved', dupBodyMsg: 'Your saved script "{title}" has exactly the same text, so this one was not saved.',
    dupTitleT: 'This name is already used', dupTitleMsg: 'You already have a saved script named "{title}". Pick another name.',
    fullTitle: 'Your script list is full', fullMsg: 'You can keep up to {max} saved scripts. Delete one before you save another.'
  },

  reset: {
    forgotLink: 'Forgot password?', forgotCurrent: 'Forgot your current password?',
    title: 'Reset password', emailSub: 'Enter the email of your account. We will send a code to reset your password.',
    send: 'Send code', sent: 'If an account uses {email}, we sent it a {n}-digit code.', save: 'Reset password', back: 'Back to Log in',
    done: 'Password changed. Log in with your new password.',
    settingsSent: 'We sent a {n}-digit code to {email}.',
    settingsNote: 'After the reset you are logged out on every device, including this one.',
    errCode: 'Enter the {n}-digit code from the email.', errNew: 'Enter a new password and repeat it.'
  },

  consent: {
    title: 'This feature needs recording',
    locked: 'Recording is turned off for your account, so practice and recording are locked.',
    msg: 'To score your speech, the app records your voice in this browser.',
    p1: 'Your audio is sent to a speech-to-text service to get the words and their timing.',
    p2: 'Pitch and pauses are measured on our server, and the result is saved to your History.',
    p3: 'You can delete any recording from History, or delete your account in Settings.',
    note: 'You can turn recording off again any time in Settings > Permissions.',
    deny: 'Not now', allow: 'Allow recording',
    toastOn: 'Recording allowed.', toastDenied: 'Recording is off. Practice stays locked until you allow it.', toastOff: 'Recording turned off.', errSave: 'Could not turn on recording. Please try again.'
  },

  eval: {
    unscored: { title: 'We could not score this recording', again: 'Record again', low_voiced_ratio: 'We could not hear enough speech. Please record again closer to the microphone.', empty_transcript: 'We could not recognise any words. Please record again in a quieter place.', off_script: 'Your recording did not match enough of the script. Read the script aloud and try again.', generic: 'We could not score this recording. Please record again.' },
    stages: { upload: 'Upload', decode: 'Decode audio', vad: 'Find speech', stt: 'Transcribe', align: 'Match words', fluency: 'Pace and pauses', pitch: 'Pitch and loudness', semantic: 'Meaning match', save: 'Save', coach: 'AI feedback' },
    percentLabel: '{n}% done', waiting: 'Waiting · #{n} in line', pendingT: 'A recording was not scored', pendingD: 'Your recording for "{title}" did not reach the server. Send it again now?', pendingOk: 'Send again', pendingDrop: 'Delete it', stepSkipped: 'Skipped', estimateNote: 'Transcription progress is estimated.',
    title: 'Analysing your recording',
    minimize: 'Minimize', doneNotice: 'Done \u2014 your report is ready', doneBadge: 'Report ready', failBadge: 'Evaluate failed', failNotice: 'Evaluate failed \u2014 open Practice to try again',
    dockLabel: 'Evaluating', dockHide: 'Tuck away', dockShow: 'Show progress',
    busyT: 'An evaluation is still running', busyD: 'Please wait until the current evaluation finishes before starting another recording.', busyOk: 'OK',
    errTitle: 'We could not transcribe your recording', errMsg: 'Nothing was scored or saved. Check your connection and try again.', retry: 'Try again',
    saved: 'Saved to History.', notSaved: 'Could not save to History. Your report is shown below.',
    errBaselineRequired: 'Record your baseline voice first, then try again.',
    errBaselineUnavailable: 'Your baseline could not be loaded right now. Nothing was scored. Please try again.',
    errBaselineNotSaved: 'Your baseline was analysed but could not be saved. Please record it again.',
    errScriptNotFound: 'This script no longer exists. Choose another text and try again.',
    errScriptEmpty: 'The practice text is empty. Choose or write a text first.',
    errScriptTooLong: 'The practice text is too long. Please use a shorter text.',
    errScriptStorage: 'Saved scripts are not available right now. Please try again.',
    errTooLong: 'This recording is longer than the allowed limit. Please choose a shorter one.',
    errTooLarge: 'This file is too large (maximum 100 MB). Please send the recording as MP3 or M4A.',
    errNoStream: 'No audio was found in this file. Please check the file and try again.',
    errFormat: 'This file format is not supported. Please upload an audio-only file.',
    errCorrupt: 'This audio could not be read. It may be damaged; try another file or record again.',
    errBaseline: 'Your saved baseline could not be used. Please record it again in Profile.',
    errNet: 'Could not reach the server. Nothing was scored or saved. Check your connection and try again.',
    errStt: 'Speech recognition is not available right now. Nothing was scored or saved. Please try again in a few minutes.',
    errServer: 'The server could not score this recording. Nothing was scored or saved. Please try again.',
    errTimeout: 'The analysis took too long and was stopped. Nothing was scored or saved. Please try again.',
    insEmpty: 'We could not recognise any words in this recording. Please record again in a quieter place, closer to the microphone.',
    noPitch: 'No pitch could be measured in this recording.',
    noVol: 'No loudness could be measured in this recording.',
    naPart: 'This part could not be scored for this recording, so there is no breakdown to show.'
  },

  report: {
    noTailAudio: 'We could not get your audio for this part.',
    title: 'Evaluation report', again: 'Practice again', history: 'View history',
    meta: '{title}{accent}', accentPart: ' · {accent}',
    txSr: 'Hover or focus a marked word to see what went wrong. Click any word or time to jump to that moment in the recording.', transcript: 'Transcript',
    txHint: 'Click any marked word to open Word Coach and listen back.',
    filterAria: 'Filter transcript highlights',
    filterAll: 'All', filterWrong: 'Wrong', filterNear: 'Near', filterMissing: 'Skipped', filterPause: 'Pauses', filterFiller: 'Fillers',
    speedAria: 'Playback speed',
    seek: 'Position in your recording', asideLabel: 'Score and next steps',
    overall: 'Overall score', outOf: '/ 100',
    parts: 'Score breakdown', partsHint: 'Select a category for details',
    pA: 'Accuracy', pF: 'Fluency and pacing', pP: 'Clarity and intonation', pS: 'Meaning match',
    pAShort: 'Accuracy', pFShort: 'Fluency', pPShort: 'Clarity', pSShort: 'Meaning',
    wA: '40%', wF: '30%', wP: '20%', wS: '10%',
    dA: '{n} of {total} words wrong or missing',
    dF: 'Pace, pauses and filler words',
    dP: 'Close matches and pitch variation',
    dS: '{n} of {total} sentences keep the meaning',
    delta: 'Progress', deltaUp: '+{d} vs your previous 3 sessions', deltaDown: '{d} vs your previous 3 sessions', deltaNeed: 'Progress shows after 6 scored sessions ({n} so far).',
    noBaseline: 'No baseline voice yet: pitch is compared with this session only.',
    lgNote: 'Clarity reflects what the recogniser heard. It is not a pronunciation grade.',
    cPace: 'Pace over time (WPM)', capPace: 'Words per minute in 5-second windows. Shaded band is the 130 to 160 target.',
    cPause: 'Pauses (seconds)', capPause: '{n} pauses of 0.25 s or more. {h} were hesitations.',
    cPitch: 'Pitch (semitones vs baseline)', capPitch: 'Range {r} st. Under 4 st sounds monotone.',
    cVol: 'Voice loudness over time (dB)', capVol: 'How loud your voice was at each moment, so you can see where you spoke loudly or softly. This is loudness, not pitch: pitch is in Clarity and intonation. Shown for reference, not scored.',
    volRead: 'Loudest around {tHi} ({hi} dB), softest around {tLo} ({lo} dB). Range {r} dB.',
    lgNatural: 'Natural (at punctuation)', lgHesitation: 'Hesitation (0.5 s or more)', lgForgot: 'Long (1.2 s or more)',
    pauseNatural: 'natural pause', pauseHes: 'hesitation', pauseForgot: 'long pause, maybe a forgotten word',
    stInsT: 'We could not score this recording',
    stInsD: "Speech covers only {p}% of the file, and at least 30% is needed.",
    stInsNotScored: "This attempt isn't scored and won't count toward your progress.",
    stInsKept: "It is deleted after {n} days.",
    stInsCta: 'Record again',
    unitWpm: 'WPM', unitSt: 'st', unitDb: 'dB', unitS: 's',
    adv_wpm: 'Pace: {v} WPM. Aim for 130 to 160.',
    adv_pause: '{v} hesitation pauses per minute. A hesitation is a pause of 0.5 s or more that is not at punctuation. Aim for 1 or fewer.',
    adv_filler: 'Filler words: {v}% of your words. Aim for under 4%.',
    adv_accuracy: 'Words wrong or skipped: {v}. Click the red and struck-through words.',
    adv_clarity: 'Words heard as close matches: {v}. Click the yellow words to review them.',
    adv_pitch: 'Pitch range {v} st. Under 4 st sounds monotone. Aim for 6 or more.',
    adv_semantic: 'Sentences that drifted from the script: {v}. Check the red words in them.',
    areaWpm: 'pace', areaPause: 'pauses', areaFiller: 'filler words', areaAccuracy: 'accuracy', areaClarity: 'clarity', areaPitch: 'pitch variation', areaSemantic: 'meaning match'
  },

  history: {
    title: 'History', sub: 'Your saved recordings and scores. Open a row to see its full report.', deleteAll: 'Delete all',
    colDate: 'Date', colScript: 'Script', colDuration: 'Duration', colScore: 'Score', colActions: 'Actions',
    open: 'Open report', delete: 'Delete',
    delT: 'Delete this recording?', delD: 'The audio and its report will be removed. This cannot be undone.', delOk: 'Delete recording',
    delAllT: 'Delete all recordings?', delAllD: 'All audio and reports will be removed. This cannot be undone.', delAllOk: 'Delete all',
    deleted: 'Recording deleted.', deletedAll: 'All recordings deleted.',
    untitled: 'Practice session', loadErr: 'Could not load your history. Reload the page to try again.',
    opening: 'Opening report…', openErr: 'Could not open this report. Please try again.', delErr: 'Could not delete. Please try again.'
  },

  profile: {
    title: 'Profile', sub: 'Your details and your 30-second baseline voice.',
    userInfo: 'Your details', editInfo: 'Edit details', changeAvatar: 'Change photo', uploadPhoto: 'Upload new photo', addPhoto: 'Upload photo', photoActions: 'Change or remove photo', removeAvatar: 'Remove photo',
    editRowAria: 'Edit {field}', unsavedOne: '1 unsaved change', unsavedMany: '{n} unsaved changes',
    discardT: 'Discard unsaved changes?', discardD: 'You have unsaved changes to your profile details. Leave without saving?', discardOk: 'Discard',
    rowName: 'Name', rowGender: 'Gender', rowAge: 'Age', rowAccent: 'Target accent', rowBaseline: 'Baseline voice', rowBaselineDone: 'Recorded on {date}', rowNotSet: 'Not set',
    baselineTitle: 'Baseline voice', baselineNote: 'Read the passage naturally, as in a normal conversation. Your pitch and pauses are compared with this recording.',
    start: 'Start recording', stop: 'Stop recording', again: 'Record again', discard: 'Discard & restart', recording: 'Recording...',
    saved: 'Baseline saved on {date}', none: 'No baseline yet', tooShort: 'Too short: record at least {n} s',
    analysing: 'Analysing your baseline...',
    listen: 'Listen to my baseline', listenAria: 'Your baseline recording',
    errListenNone: 'No baseline recording was found.', errListen: 'Could not load your baseline recording. Please try again.',
    errInsufficient: 'We could not hear enough speech in this recording. Please record again, reading the passage aloud.',
    toastSaved: 'Baseline voice saved.', timerSuffix: ' / {t}', progress: 'Baseline recording progress',
    okAvatar: 'Photo updated.', okRemoved: 'Photo removed.',
    removeT: 'Remove profile photo?', removeD: 'Your photo will be deleted. Your initial is shown instead.', removeOk: 'Remove', errImage: 'Choose an image file.',
    errAvatarSave: 'Could not save your profile picture. Please try again.',
    errAvatarRemove: 'Could not remove your profile picture. Please try again.'
  },

  pm: {
    displayName: 'Your name', displayNamePh: 'What should we call you?', errName: 'Enter your name.',
    titleFirst: 'Welcome. Tell us how you want to practice', titleEdit: 'Edit your details',
    subFirst: 'Choose your accent to continue. Gender and age are optional.',
    subEdit: 'Update your details and press Save.',
    gender: 'Gender', optional: '(optional)', genderPh: 'Prefer not to say', genders: ['Male', 'Female', 'Other'],
    age: 'Age', agePh: 'For example 21',
    accent: 'Target accent', accents: ['American English', 'British English'],
    errAge: 'Enter an age between 1 and 120, or leave it empty.', errAccent: 'Choose one accent.',
    saved: 'Details saved.', saveErr: 'Could not save your details. Please try again.'
  },
  pass: {
    title: 'Change password', sub: 'Enter your current password, then choose a new one. You stay logged in.', username: 'Email',
    current: 'Current password', newPass: 'New password', newPass2: 'Repeat new password',
    errEmpty: 'Fill in all three password fields.', errMismatch: 'The two new passwords do not match.',
    errSame: 'The new password must be different from the current one.', errWrong: 'The current password is not correct.',
    errRate: 'Too many attempts. Please wait a few minutes and try again.', ok: 'Password changed.'
  },
  audio: {
    title: 'Audio settings', sub: 'Choose the microphone used for practice, your baseline and the word and sentence coach.', mic: 'Microphone',
    micDefault: 'Default microphone', micN: 'Microphone {n}',
    micHint: 'Device names are hidden until you allow the microphone. Press Test microphone to show them.',
    micGone: 'The chosen microphone was not found. Using the default microphone.',
    test: 'Test microphone', testing: 'Say a few words...', testOk: 'The microphone is working.', ok: 'Audio settings saved.'
  },
  settings: { emailReminders: 'Email reminders', emailRemindersHelp: 'One email 30 minutes before each scheduled session (08:00 for all-day sessions).',
    emailWeekly: 'Report email', emailWeeklyHelp: 'Your weekly report every Monday and your monthly report when a month ends, by email. Off unless you turn it on.', saveError: 'Could not save this setting. Try again.', title: 'Settings', sub: 'Manage your practice preferences, audio, reading speed, and account security.', navLabel: 'Settings sections', groupPrefs: 'Preferences', groupAccount: 'Account', generalPerms: 'General & Permissions', generalPermsSub: 'Manage practice reminders and voice recording permission.', back: 'Back', permissions: 'Permissions', audio: 'Audio', speed: 'Reading speed', password: 'Password', delete: 'Delete account' },
  del: {
    title: 'Delete account', sub: 'This permanently deletes your account with all your recordings, your baseline, your scripts and your practice history. It cannot be undone.',
    password: 'Enter your current password to confirm', agree: 'Agree',
    errWrong: 'The password is not correct. Nothing was deleted.', errRate: 'Too many attempts. Please wait a few minutes and try again.',
    failed: 'Your account could not be deleted right now. Please try again later.', done: 'Your account was deleted.'
  },
  speed: {
    title: 'Reading speed', sub: 'Choose the range of the follow-along speed slider on Practice ({lo}–{hi} words per minute).',
    min: 'Slowest speed', max: 'Fastest speed',
    auto: 'Auto speed', autoNote: 'While recording, tap the sentence you have reached: the speed slider adjusts to how fast you read. You can still move it yourself.', wpm: '{n} wpm', reset: 'Use default',
    errOrder: 'The slowest speed must be lower than the fastest speed.', ok: 'Reading speed saved.', err: 'Could not save the reading speed. Please try again.'
  },
  perm: { title: 'Permissions', sub: 'Control recording in this browser.', allow: 'Allow recording', note: 'Needed to record and score your speech.', offWarning: 'Practice and recording are locked until you turn this on again. Your past reports stay available.' },
  overview: {
    title: 'Overview',
    verdict_good: 'A strong take. Keep it this steady.',
    verdict_fair: 'A solid base, with clear room to improve.',
    verdict_improve: 'A few areas need work before this sounds confident.',
    verdict_more: 'This take needs more practice. Fix one thing at a time.',
    na: 'No overall assessment: one part could not be scored.',
    strongest: 'Strongest', improve: 'Improve', focus: 'Focus next', allGood: 'All four parts are in good shape.',
    gPace: 'Pace', gHes: 'Hesitations', gFiller: 'Fillers', gWrong: 'Word errors', gPitch: 'Pitch range', gWords: '{n}/{total}',
    tPace: 'Target: 130–160', tHes: 'Target: ≤ 1.0/min', tFiller: 'Target: ≤ 4%', tWrong: 'Low errors', tPitch: 'Target: ≥ 6 st',
    keyNumbers: 'Key numbers', onTarget: 'On target', workOn: 'Work on it',
    coachWho: 'Assistant',
    aiLabelNoScore: 'AI feedback on this recording',
    ruleLabelNoScore: 'Tips for your next recording',
    insLowSummary: 'Most of this recording was silence, so it could not be checked.',
    insLowFocus1: 'Start speaking soon after you press record.',
    insLowFocus2: 'Keep the microphone close and make sure it is not muted.',
    insLowNext: 'Record again and read the text aloud from start to finish.',
    insEmptySummary: 'No words could be recognised in this recording, so it could not be checked.',
    insEmptyFocus1: 'Speak clearly in English at a steady volume.',
    insEmptyFocus2: 'Reduce background noise if you can.',
    insEmptyNext: 'Record again in a quiet place.',
    aiLabel: 'AI feedback, based on your scores',
    ruleLabel: 'Summary based on your scores',
    nextStep: 'Next step',
    coachPlaceholder: 'Well done for finishing this take! Every run-through makes the next one easier. Read the focus point below, then give it one more try.'
  },
  gate: {
    title: 'Record your baseline voice',
    msg: 'We compare your pitch and pauses with your own voice. Read the passage below once, in a natural voice. It takes about 30 seconds.',
    passage: 'Good morning, everyone, and thank you for joining me today. My name is Alex, and I would like to share a short story about learning to speak with confidence. At first, my voice shook, and my words felt too fast. Slowly, I learned to breathe, to pause, and to look at my audience. Now, each time I speak, I try to be clear, calm, and kind. Thank you for listening.',
    note: 'Your baseline is only used to compare your pitch and pauses. You can record it again in Profile.',
    start: 'Start recording', retry: 'Record again', sendAgain: 'Try again', notSent: 'Your recording did not reach the server. It is kept: try again.', analysingBtn: 'Analysing...', logout: 'No record and log out', done: 'Continue'
  },
  tip: {
    wrong: 'Wrong word: heard as a different word. Counts against Accuracy.',
    near: 'Close match: heard as a close-sounding word. Counts in Clarity, not Accuracy.',
    missing: 'Skipped: not found in the transcript. Counts against Accuracy.',
    fillerAfter: 'Filler word “{f}” right after it. Counts in Fluency.',
    hesAfter: 'Hesitation pause of {d} s right after it. Counts in Fluency.',
    forgotAfter: 'Long pause of {d} s right after it (maybe a forgotten word). Counts in Fluency.',
    after: 'After “{w}”',
    hes: 'Hesitation pause of {d} s: 0.5 s or more, not at punctuation. Counts in Fluency.',
    forgot: 'Long pause of {d} s: 1.2 s or more, maybe a forgotten word. Counts in Fluency.',
    filler: 'Filler word “{f}”. Counts in Fluency.',
    wrongT: 'wrong word', nearT: 'close match', missT: 'skipped'
  },
  part: {
    view: 'View details', title: 'Score details', backToOverall: 'Back to overall', toc: 'Contents', tabsLabel: 'Score parts', weight: 'Weight in the overall score: {w}',
    band_good: 'Strong', band_mid: 'Fair', band_low: 'Needs work',
    assess: 'Assessment', measured: 'What we measured', suggest: 'Suggestions', review: 'Words to review',
    reviewHint: 'Click a word to hear it in the recording.', more: '+{n} more', nothing: 'Nothing to fix here. Keep practicing to confirm it.',
    colMeasure: 'Measure', colNote: 'What it means', colCount: 'Count', colResult: 'Your result', colTarget: 'Target', colScore: 'Part score',
    A_good: 'Almost every word of the script was heard as written ({ok} of {total}).',
    A_mid: 'Most words match the script, but {bad} of {total} were wrong or skipped.',
    A_low: '{bad} of {total} words were wrong or skipped. Your reading and the script differ quite a lot.',
    A_total: 'Words in the script', A_totalH: 'Every word you were asked to read',
    A_wrong: 'Wrong words', A_wrongH: 'Heard as a different word',
    A_miss: 'Skipped words', A_missH: 'Not found in the transcript',
    A_near: 'Close matches', A_nearH: 'Counted in Clarity, not here',
    A_formula: 'Accuracy = 100 × (1 − {bad} ÷ {total}) = {a}. Filler words are not counted here; they are in Fluency.',
    A_tipWrong: 'Re-read the {n} word(s) marked red, slowly, then read the whole sentence again.',
    A_tipMiss: '{n} word(s) were skipped. Keep your eyes one phrase ahead of your voice so no word gets lost.',
    F_good: 'Your pace, pauses and filler words are steady.',
    F_mid: 'Your delivery is fairly steady, with some points to smooth out.',
    F_low: 'Your delivery is uneven and needs work.',
    F_watch: 'Look at: {areas}.',
    F_pace: 'Pace', F_paceT: 'Target: 130 to 160 WPM',
    F_pause: 'Hesitation pauses', F_pauseT: 'Aim for 1 or fewer per minute',
    F_filler: 'Filler words', F_fillerT: 'Aim for under 4% of your words',
    F_avg: 'Fluency is the average of these three part scores.',
    F_paceRead: '{n} of {total} five-second windows were inside the 130 to 160 target. The pace score uses your average pace over the whole recording.',
    F_pauseRead: 'Longest pause: {d} s at {t}. {h} of {n} pauses were hesitations.',
    F_tipSlow: 'Your pace was {v} WPM, below the 130 to 160 target. Join phrases together instead of stopping between them.',
    F_tipFast: 'Your pace was {v} WPM, above the 130 to 160 target. Breathe at each comma and full stop.',
    F_tipPause: '{v} hesitation pauses per minute (aim for 1 or fewer). Read each sentence silently once before saying it, so the next words are ready.',
    F_tipFiller: 'Filler words were {v}% of your words (aim for under 4%). Swap “um” for a short silent pause.',
    P_good: 'Your words were recognised clearly and your pitch has good variety.',
    P_mid: 'Fair: some words were heard as close matches, or your pitch is fairly flat.',
    P_low: 'Clarity and pitch variety both need work.',
    P_watch: 'Look at: {areas}.',
    P_clar: 'Clarity (as recognised)', P_clarT: 'Fewer close matches is better',
    P_pitch: 'Pitch range', P_pitchT: 'Aim for 6 st or more. Under 4 st sounds monotone',
    P_avg: 'Clarity and intonation is the average of these two part scores.',
    P_tipNear: '{n} word(s) were heard as close matches. Replay them in the transcript, then say each one slowly and clearly. A close match can also come from the microphone or background noise, not only from pronunciation.',
    P_tipMono: 'Your pitch range was {v} st, which sounds monotone (under 4 st). Pick two key words in each sentence and give them more rise or fall.',
    P_tipRange: 'Your pitch range was {v} st. Aim for 6 st or more by lifting your voice on key words.',
    S_good: 'Almost every sentence keeps the meaning of the script.',
    S_mid: 'Most sentences keep the meaning, but {n} of {total} drifted.',
    S_low: '{n} of {total} sentences drifted from the meaning of the script.',
    S_ok: 'Sentences matching meaning', S_okT: 'Similarity of 0.82 or more',
    S_listTitle: 'Similarity per sentence', S_listHint: 'Rephrasing is fine when the meaning stays the same. Sentences below 0.82 are marked red.',
    S_tipDrift: 'Check the {n} red sentence(s): skipped or replaced key words change the meaning.'
  },
  feedback: {
    title: 'Report a problem', modalNote: 'Tell us what went wrong. The team gets your message right away.',
    label: 'Your message', guidePlaceholder: 'What happened, or what would make the app better?', modalPlaceholder: 'What happened? What did you expect to happen?',
    askBtn: 'Ask the assistant',
    ask: {
      app: { note: 'Not sure how to use something?', q: 'What can I do with this app?' },
      script: { note: "Don't know how to make a script?", q: 'How do I make a script?' },
      scripts: { note: 'Not sure how to open, edit or save your scripts?', q: 'How do I edit or save my scripts?' },
      pick: { note: 'Not sure which text to practice with?', q: 'How do I choose a text to practice?' },
      record: { note: "Don't know how to record or upload your voice?", q: 'How do I record my speech?' },
      practice: { note: "Don't know how to practice?", q: 'How do I practice?' },
      report: { note: 'Not sure how to read your report?', q: 'How do I read my report?' },
      score: { note: 'Not sure how this score is counted?', q: 'How is my score calculated?' },
      checkin: { note: "Don't know how to check in to a session?", q: 'How do I check in to a planned session?' },
      plan: { note: "Don't know how to plan a practice session?", q: 'How do I plan a practice session?' },
      schedule: { note: "Don't know how to use Schedule?", q: 'How do I plan a practice session?' },
      history: { note: 'Not sure how to use your practice history?', q: 'How do I see my past sessions?' },
      charts: { note: 'Not sure what these charts show?', q: 'What do the charts on Home show?' },
      profile: { note: "Don't know how to change your profile or baseline?", q: 'How do I edit my profile?' },
      settings: { note: "Don't know how to change a setting?", q: 'What can I change in Settings?' }
    },
    sentWith: 'Sent with:', count: '{n} / {max}', send: 'Send', sendGuide: 'Send to the team', tryAgain: 'Try again',
    attachSession: 'Attach the ID of this practice session', attachScript: 'Attach the script name "{title}"',
    empty: 'Write a short message first.', tooLong: 'Your message is too long. Keep it under {max} characters.',
    rateLimited: 'You have sent a lot of reports. Try again in {s} s.',
    timeout: 'Sending took too long. Your message is still here.', failed: 'Could not send. Your message is still here.',
    sent: 'Thank you! The team has your message.', flag: 'Report a problem', flagWith: 'Report a problem with {name}', flagWindow: 'Report a problem with this window'
  },
  chart: { table: 'View as table', time: 'Time', value: 'Value', type: 'Type', minutes: 'Minutes' },
  help: {
    open: 'Open the Assistant', title: 'Assistant', newChat: 'New chat', send: 'Send', inputLabel: 'Your question', placeholder: 'Ask how to use the app…',
    hello: 'Hi! Ask me how to use this app, what your scores mean, or how your practice is going.',
    starter1: 'How do I make a script?', starter2: 'How did I do last time?', starter3: 'How is my score calculated?',
    quota: '{n} / {max} messages left today', count: '{n} / {max}', thinking: 'The assistant is writing',
    tooFast: 'You are sending messages too fast. Try again in {n} s.', tooLong: 'Keep your question to {max} characters.',
    error: 'Could not reach the assistant. Check your connection and try again.',
    act: {
      home: 'Open Home', history: 'Open History', latestReport: 'Open my latest report', weeklyReport: 'Open my report', scriptStudio: 'Open Script Studio', practice: 'Open Practice',
      schedule: 'Open Schedule', newEvent: 'Plan a session', profile: 'Open Profile', settings: 'Open Settings',
      setPermissions: 'Open Permissions', setAudio: 'Open Audio settings', setSpeed: 'Open Reading speed', setPassword: 'Open Change password',
      setDelete: 'Open Delete account', feedback: 'Report a problem', guideHome: 'Guide: Home', guideScript: 'Guide: Script',
      guidePractice: 'Guide: Practice', guideSchedule: 'Guide: Schedule', guideProfile: 'Guide: Profile & Settings',
      guideEvaluate: 'Guide: How we evaluate', guideFeedback: 'Guide: Feedback'
    }
  }
};
TEXT.schedule = {
  linkGone: 'This scheduled session is no longer available.',
  chooseDate: 'Choose date',
  chooseTime: 'Choose time',
  pickerHour: 'Hour',
  pickerMinute: 'Minute',
  pickerPeriod: 'AM/PM',
  pickerAM: 'AM',
  pickerPM: 'PM',
  pickerApply: 'Apply',
  pickerNoTime: 'Choose a time',
  checkInClosed: 'This practice window has closed.',
  fixedScript: 'The script is fixed for this scheduled practice.',
  savedUnavailable: 'This saved script is no longer available',
  savedUnavailableDetail: 'You can still practice with free choice.',
  practiceFree: 'Practice with free choice',
  checkInRetry: 'Could not load the script. Please try check-in again.',
  completeRetry: 'Your result was saved, but the session could not be marked done.', practiceOther: 'Practice with another text',
  reminderSentAt: 'Reminder sent at {time}', reminderTooClose: 'Reminder not sent: too close to start', reminderNotSent: 'Reminder not sent', remindersOff: 'Reminders are off', reminderWillSend: 'Reminder will be sent at {time}', timesIn: 'Times shown in {tz}',
  genTitle: 'Preparing your script',
  genProgress: 'Generating your script...',
  genNoTopic: 'No template matches this length and category.',
  genError: 'Could not generate the script. Please try again.',
  genTimeout: 'Script generation timed out. Please try again.',
  genRetry: 'Try again',
  aiReadOnly: 'AI script (read only)',
  scheduledScript: 'Script: {title}',
  checkInComplete: 'Check-in complete',
  viewResult: 'View result',
  resultUnavailable: 'Result not available',
  scheduledPractice: 'Scheduled practice',
  backToday: 'Back to today',
  edit: 'Edit',
  editEvent: 'Edit practice event',
  editRepeat: 'Changes apply to this session and the ones after it.',
  editTooLate: 'This session has started and can no longer be changed.',
  scheduleLocked: 'Date and time are locked once the reminder is sent.',
  scheduleLockedError: 'The reminder has already been sent, so the date and time can no longer change.',
  deleteSingleQuestion: 'Delete this practice event?',
  deleteFollowingQuestion: 'Delete this session and the ones after it?',
  updated: 'Practice event updated',
  limitReached: 'You already have the maximum number of planned events. Delete one to add another.', eventGone: 'This session no longer exists.', conflictWhat: 'This practice event', errRateLimited: 'Too many changes in a short time. Wait a moment and try again.', errNetwork: 'Cannot reach the server. Check your connection.', errServer: 'The schedule could not be saved or loaded.', tryAgain: 'Try again',
  title: 'Schedule', intro: 'Plan practice sessions and check in when they start.', newEvent: 'New practice event',
  scriptLabel: 'Script', scriptFree: 'Free choice', scriptSaved: 'Saved script', scriptAi: 'AI generated', scriptAiLine: 'AI script', scriptTitle: 'Script: {title}', savedSelect: 'Choose a saved script', savedPlaceholder: 'Choose a saved script', savedLoading: 'Loading saved scripts...', savedEmpty: 'You have no saved scripts yet.', savedError: 'Could not load saved scripts.', savedUnavailable: '{title} (no longer available)', retry: 'Retry', aiHelp: 'A script is written for you when you check in. Pick a length and a category.', aiNeedsLength: 'Pick a length for an AI script.', aiNeedsCategory: 'Pick a category for an AI script.', savedMissing: 'Choose a saved script.',
  pickerMonth: 'Month',
  pickerYear: 'Year',
  chooseMonthYear: 'Choose month and year',
  previousYear: 'Previous year',
  nextYear: 'Next year',
  pickerGo: 'Go',
  viewLabel: 'Schedule view', monthView: 'Month', weekView: 'Week', previousWeek: 'Previous week', nextWeek: 'Next week',
  addPracticeOn: 'Add practice on {date}', previous: 'Previous month', nextMonth: 'Next month', today: 'Today', empty: 'Pick a day to plan your first practice.', nothing: 'Nothing planned for this day.', more: '+{n} more', sessionOne: '{date}, {count} session: {statuses}', sessionMany: '{date}, {count} sessions: {statuses}', noSessions: '{date}, no sessions',
  upcoming: 'Upcoming', active: 'Now', activeLegend: 'Active', done: 'Done', missed: 'Missed', date: 'Date', time: 'Time', length: 'Length', note: 'Note', repeat: 'Repeat', none: 'None', daily: 'Daily', weekly: 'Weekly', custom: 'Custom days', until: 'Until (optional)', reminder: 'Reminder: {n} minutes before', save: 'Save',
  past: 'Pick a time in the future.', invalid: 'Enter a valid date and time.', invalidLength: 'Choose a valid length.', invalidNote: 'The note is too long.', invalidRepeat: 'Choose a valid repeat.', invalidDays: 'Pick at least one day.', invalidUntil: 'Until must be on or after the event date.', minutes: '{n} min', count: '{n}/{max}',
  repeatOn: 'Repeat on',
  customOption: 'Custom',
  noSessionsSummary: '0 sessions.',
  noEndDate: 'No end date',
  anyLength: 'Any length', anyCategory: 'Any category',
  allDay: 'All day', reminderAllDay: 'Reminder: {hour}:00 AM on the day', allDayToday: 'An all-day session must be on a later day.', any: 'Any', category: 'Category', colour: 'Colour', ends: 'Ends', endNever: 'No end', endUntil: 'Until date', endCount: 'After N sessions', numberSessions: 'Number of sessions', countHelp: 'Counts the first session', invalidCount: 'Enter a whole number from 1 to 99.', invalidCategory: 'Choose a category.', invalidColor: 'Choose a colour.', colors: { lime: 'Lime', blue: 'Blue', green: 'Green', amber: 'Amber', brown: 'Brown', red: 'Red', slate: 'Slate', gray: 'Gray', sky: 'Sky' },
  noEndSummary: 'Repeats with no end date.',
  sessionsSummary: '{n} sessions, last on {date}.',
  sessionMarker: 'session',
  repeats: 'Repeats {kind}', repeatsUntil: 'Repeats {kind} until {date}', dailyLower: 'daily', weeklyLower: 'weekly', customLower: 'on custom days', delete: 'Delete', deleted: 'Practice event deleted', created: 'Practice event created', weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
};
TEXT.schedule.todayPanel = {
  heading: "Today's practice",
  scriptFree: 'Free choice script',
  scriptSaved: 'Saved script: {title}',
  scriptSavedNoTitle: 'Saved script',
  scriptAi: 'AI generated script',
  previousPractices: 'Previous practices',
  nextPractices: 'Next practices',
  showing: 'Showing practices {start} to {end} of {total}',
  details: 'Details, {time}, {length}',
  closesIn: 'Closes in {time}',
  startsIn: 'Starts in {time}',
  completedAt: 'Completed at {time}',
  windowClosed: 'Window closed',
  opensAt: 'Opens at {time}',
  hour: 'hour',
  hours: 'hours',
  minute: 'minute',
  minutes: 'minutes',
  lessThanMinute: 'less than a minute',
  weekCount: '{done}/{total} done this week',
  noStreak: 'No streak yet',
  streak: '{n}-week streak',
  checkIn: 'Check in',
  nothing: 'Nothing planned today.',
  plan: 'Plan practice',
  dot: '{day}: {state}',
  days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  letters: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
  states: { done: 'done', active: 'active', upcoming: 'upcoming', missed: 'missed', none: 'none' }
};
TEXT.schedule.motivation = {
  doneToday: "Nice work. Today's practice is done.",
  keepStreak: 'One session keeps your {n}-week streak alive.',
  windowOpen: 'Your practice window is open. {len} minutes is enough.',
  pickUp: 'Missed one? Pick up today. Consistency beats perfection.',
  plan: 'Plan your next practice to start a streak.'
};
TEXT.wc = { title: 'Practice', heardAs: 'Heard as: {x}', hearIt: 'Hear it', hearYourself: 'Hear yourself', tryAgain: 'Record again', stop: 'Stop', checking: 'Checking...', recognised: 'Recognised as {x}', close: 'Close, listen again', heard: 'Heard {y}', notHeard: "We couldn't hear that, try again", sampleVoice: 'Sample voice from your browser', practiceOnly: 'Practice only: your score does not change', practiceSentence: 'Practice this sentence', stillWrong: 'Still to practice: {x}', errMic: 'Microphone unavailable. Check your permissions and device.', errRate: 'Too many attempts. Please try again later.', errStt: 'Speech recognition is unavailable. Try again later.', errNet: 'Could not check the recording. Try again.', closeLabel: 'Close practice', timer: '{elapsed} / {max}' };
TEXT.report.playFrom = 'Play from {t}';
/* Language Switch (Settings > General and the Landing Gear). Language names stay in their own language. */
TEXT.lang = { title: 'Language', sub: 'Language of buttons and menus. Practice stays in English.', gear: 'Change language', en: 'English', vi: 'Tiếng Việt' };
export const TOPICS = TEXT.topics;


/* ---------- UI language ----------
   English is TEXT. Another language is a Language Pack (i18n_vi.js) that holds only the keys it
   translates; a key it does not hold falls back to English. The choice is kept in this browser. */
export const UI_LANGS = ['en', 'vi'];
const LANG_STORE_KEY = 'voxora.ui.lang';
const LANG_PACKS = {};
function readLang() {
  try { const v = localStorage.getItem(LANG_STORE_KEY); return UI_LANGS.includes(v) ? v : 'en'; } catch (_) { return 'en'; }
}
let ui_lang = readLang();
export function uiLang() { return ui_lang; }
export function registerLangPack(code, pack) {
  LANG_PACKS[code] = pack;
  if (code === ui_lang && typeof document !== 'undefined') document.documentElement.lang = code;
}
/* A stored value shown on screen (gender, accent): the pack's words for it, the value itself otherwise */
export function valueText(value) {
  const shown = ui_lang === 'en' ? null : LANG_PACKS[ui_lang]?.values?.[value];
  return shown || value;
}
/* Saves the choice and reloads, so every screen is drawn again in the new language */
export function setUiLang(code) {
  if (!UI_LANGS.includes(code) || code === ui_lang) return;
  ui_lang = code;
  try { localStorage.setItem(LANG_STORE_KEY, code); } catch (_) { /* storage off: the choice lasts until reload */ }
  if (typeof location !== 'undefined') location.reload();
}

/* ---------- text helpers ---------- */
const lookUp = (root, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), root);
export function T(path, vars) {
  const pack = ui_lang === 'en' ? null : LANG_PACKS[ui_lang];
  const own = pack ? lookUp(pack, path) : null;
  const en = lookUp(TEXT, path);
  // A group asked for whole (a key list such as schedule.colors) gets English for the keys the pack leaves out
  const v = own == null ? en : (own && typeof own === 'object' && !Array.isArray(own) && en && typeof en === 'object' ? { ...en, ...own } : own);
  if (v == null) { console.error('Missing TEXT key: ' + path); return path; }
  if (typeof v !== 'string') return v;
  return vars ? v.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? vars[k] : '{' + k + '}')) : v;
}
export function applyText(root) {
  root = root || document;
  $$('[data-t]', root).forEach(e => { e.textContent = T(e.getAttribute('data-t')); });
  $$('[data-t-ph]', root).forEach(e => { e.setAttribute('placeholder', T(e.getAttribute('data-t-ph'))); });
  $$('[data-t-title]', root).forEach(e => { e.setAttribute('title', T(e.getAttribute('data-t-title'))); });
  $$('[data-t-aria]', root).forEach(e => { e.setAttribute('aria-label', T(e.getAttribute('data-t-aria'))); });
}
