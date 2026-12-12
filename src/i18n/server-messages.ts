/**
 * Translates English messages that services/validators return (they stay English in the code, tests and database).
 * Each rule maps an exact English template to a key in the `msg` catalog (messages/*.json). `{name}` captures a value that
 * is passed to the translation; numeric-looking names capture digits; `rest` is itself translated (prefixes like
 * "Item 2: ..."); `notes` is a "; "-separated list of "platform: note" items. A message of several sentences is
 * translated sentence by sentence. Anything without a rule (stored errors, third-party text) is returned unchanged.
 * To cover a new message: add a rule here and the key to BOTH message files (a unit test checks every rule).
 */
export type Translate = (key: string, values?: Record<string, string | number>) => string;

export const SERVER_MESSAGE_RULES: ReadonlyArray<readonly [key: string, template: string, example: string]> = [
  // Caption / composer validation
  ["captionOrMedia", "Write a caption or add an image or video.", "Write a caption or add an image or video."],
  ["captionTooLong", "Caption is longer than {n} characters.", "Caption is longer than 5000 characters."],
  ["igNeedsMedia", "Instagram needs at least one image or video.", "Instagram needs at least one image or video."],
  ["igCaptionLimit", "Instagram captions are limited to {max} characters (now {now}).", "Instagram captions are limited to 2200 characters (now 2300)."],
  ["igHashtags", "Instagram allows at most {max} hashtags (now {now}).", "Instagram allows at most 30 hashtags (now 31)."],
  ["threadsLimit", "Threads posts are limited to {max} characters (now {now}; emoji count as their byte size).", "Threads posts are limited to 500 characters (now 510; emoji count as their byte size)."],
  ["selectAccount", "Select at least one account.", "Select at least one account."],
  ["selectAccount", "Select at least one account", "Select at least one account"],
  ["overridePrefix", "{platform} override: {rest}", "Instagram override: Instagram needs at least one image or video."],
  ["platformPrefix", "{platform}: {rest}", "Facebook: Facebook posts can have photos or a single video, not both."],
  ["itemPrefix", "Item {n}: {rest}", "Item 2: video must be at least 3 s long for Instagram."],
  ["reelPrefix", "Reel: {rest}", "Reel: could not read the video length."],
  ["videoPrefix", "Video: {rest}", "Video: could not read the video length."],
  ["sameMediaTwice", "The same image or video was added twice.", "The same image or video was added twice."],
  ["maxMediaNow", "A post can have at most {max} images or videos (now {now}).", "A post can have at most 10 images or videos (now 11)."],
  ["maxMedia", "A post can have at most {max} images or videos.", "A post can have at most 10 images or videos."],
  ["fbMix", "Facebook posts can have photos or a single video, not both.", "Facebook posts can have photos or a single video, not both."],
  ["imageSizeUnreadable", "Could not read the image size", "Could not read the image size"],
  ["imageTooTall", "Image is too tall for Instagram ({w}x{h}). Allowed: between 4:5 and 1.91:1.", "Image is too tall for Instagram (800x1600). Allowed: between 4:5 and 1.91:1."],
  ["imageTooWide", "Image is too wide for Instagram ({w}x{h}). Allowed: between 4:5 and 1.91:1.", "Image is too wide for Instagram (2000x800). Allowed: between 4:5 and 1.91:1."],
  ["videoLengthUnreadable", "could not read the video length.", "could not read the video length."],
  ["igVideoMin", "video must be at least {s} s long for Instagram.", "video must be at least 3 s long for Instagram."],
  ["igVideoMax", "video is too long for Instagram (max {max} {unit}).", "video is too long for Instagram (max 15 min)."],
  ["threadsVideoMax", "video is too long for Threads (max {max} {unit}).", "video is too long for Threads (max 5 min)."],
  // Scheduling
  ["pickValidTime", "Pick a valid date and time.", "Pick a valid date and time."],
  ["pickMinLead", "Pick a time at least {n} minutes from now.", "Pick a time at least 2 minutes from now."],
  ["scheduleMaxDays", "You can schedule at most {n} days ahead.", "You can schedule at most 60 days ahead."],
  // Post RPC / service results
  ["postNotFound", "Post not found.", "Post not found."],
  ["notDraft", "This post is no longer a draft or scheduled post, so it can't be changed. It may already be publishing.", "This post is no longer a draft or scheduled post, so it can't be changed. It may already be publishing."],
  ["notScheduled", "This post is no longer scheduled. It may already be publishing.", "This post is no longer scheduled. It may already be publishing."],
  ["locked", "Publishing has already started for this post, so it can't be changed any more.", "Publishing has already started for this post, so it can't be changed any more."],
  ["conflict", "This post was changed somewhere else (another tab or device). Reload the page to see the latest version, then re-apply your edits.", "This post was changed somewhere else (another tab or device). Reload the page to see the latest version, then re-apply your edits."],
  ["badAccount", "Some selected accounts are not connected or active.", "Some selected accounts are not connected or active."],
  ["badMedia", "A selected image or video was not found. Please upload it again.", "A selected image or video was not found. Please upload it again."],
  ["inactiveAccount", "One of the selected accounts needs to be reconnected (Social Accounts).", "One of the selected accounts needs to be reconnected (Social Accounts)."],
  ["nothingToPublish", "There is nothing to publish.", "There is nothing to publish."],
  ["somethingWrong", "Something went wrong. Please try again.", "Something went wrong. Please try again."],
  ["couldNotSaveDraft", "Could not save the draft", "Could not save the draft"],
  ["couldNotQueue", "Could not queue the post", "Could not queue the post"],
  ["couldNotCreate", "Could not create the post", "Could not create the post"],
  ["accountsNotActive", "Some selected accounts are not active", "Some selected accounts are not active"],
  ["mediaNotAttached", "The media could not be attached. Please upload it again.", "The media could not be attached. Please upload it again."],
  ["invalidInput", "Invalid input", "Invalid input"],
  ["invalidRequest", "Invalid request.", "Invalid request."],
  ["sentToN8n", "Sent to n8n. Statuses update in a few seconds; reload to see the result.", "Sent to n8n. Statuses update in a few seconds; reload to see the result."],
  ["scheduled", "Scheduled.", "Scheduled."],
  ["couldNotSchedule", "Could not schedule the post.", "Could not schedule the post."],
  ["unscheduled", "Unscheduled. The post is a draft again.", "Unscheduled. The post is a draft again."],
  ["scheduledCancelled", "Scheduled post cancelled. It will not be published.", "Scheduled post cancelled. It will not be published."],
  ["duplicateNoAccounts", "None of this post's accounts are connected any more. Reconnect an account first.", "None of this post's accounts are connected any more. Reconnect an account first."],
  ["couldNotRetry", "Could not retry. Please try again.", "Could not retry. Please try again."],
  ["nothingResent", "Nothing was re-sent.", "Nothing was re-sent."],
  ["notRetriedYet", "Not retried yet.", "Not retried yet."],
  ["nothingToRetry", "Nothing to retry: the status changed, or the account needs to be reconnected.", "Nothing to retry: the status changed, or the account needs to be reconnected."],
  ["retryingOne", "Retrying 1 target. Reload in a few seconds to see the result.", "Retrying 1 target. Reload in a few seconds to see the result."],
  ["retrying", "Retrying {n} targets. Reload in a few seconds to see the result.", "Retrying 3 targets. Reload in a few seconds to see the result."],
  ["alreadyPublishedOne", "1 target was already published and marked as such.", "1 target was already published and marked as such."],
  ["alreadyPublished", "{n} targets were already published and marked as such.", "2 targets were already published and marked as such."],
  ["note", "Note: {notes}.", "Note: facebook: already published (confirmed by the platform), so it was not posted again."],
  ["noteAlreadyPublished", "already published (confirmed by the platform), so it was not posted again", "already published (confirmed by the platform), so it was not posted again"],
  ["noteNoLink", "{rest} (no link available: the platform does not expose it for a container)", "already published (confirmed by the platform), so it was not posted again (no link available: the platform does not expose it for a container)"],
  ["noteHold", "not retried: the platform still shows its container as {state}, so a publish may be in flight. Check again in a few minutes, or use Mark as published", "not retried: the platform still shows its container as ready, so a publish may be in flight. Check again in a few minutes, or use Mark as published"],
  ["noteUnchecked", "could not be checked on the platform before retrying; if the earlier attempt did publish, this may create a duplicate", "could not be checked on the platform before retrying; if the earlier attempt did publish, this may create a duplicate"],
  ["invalidLink", "Enter a valid http(s) link, or leave it empty.", "Enter a valid http(s) link, or leave it empty."],
  ["couldNotUpdateTarget", "Could not update the target.", "Could not update the target."],
  ["markedPublished", "Marked as published.", "Marked as published."],
  ["targetNotUnknown", "This target is no longer in the unknown state.", "This target is no longer in the unknown state."],
  ["couldNotCancelTarget", "Could not cancel the target.", "Could not cancel the target."],
  ["targetRemoved", "Target removed from this post.", "Target removed from this post."],
  ["onlyPendingCancel", "Only pending targets can be cancelled.", "Only pending targets can be cancelled."],
  ["couldNotDelete", "Could not delete the post.", "Could not delete the post."],
  ["postBusy", "This post is being published right now. Try again when it finishes.", "This post is being published right now. Try again when it finishes."],
  ["postDeleted", "Post deleted.", "Post deleted."],
  ["videoWarning", "Warning: Reconnect this Page to allow video publishing ({names}); the video may fail to publish there.", "Warning: Reconnect this Page to allow video publishing (My Page); the video may fail to publish there."],
  ["publishingNotConfigured", "Publishing is not configured on the server (N8N_BASE_URL).", "Publishing is not configured on the server (N8N_BASE_URL)."],
  ["publishingSetupWorkflow", "Publishing setup failed: workflow was not created.", "Publishing setup failed: workflow was not created."],
  // Media
  ["onlyJpeg", "Only JPEG images are accepted", "Only JPEG images are accepted"],
  ["onlyMp4Mov", "Only MP4 and MOV videos are accepted", "Only MP4 and MOV videos are accepted"],
  ["invalidImage", "Invalid image", "Invalid image"],
  ["invalidVideo", "Invalid video", "Invalid video"],
  ["imageTooLarge", "Image is larger than 8 MB", "Image is larger than 8 MB"],
  ["videoTooLarge", "Video is larger than 50 MB", "Video is larger than 50 MB"],
  ["storageLimit", "Storage limit reached ({gb} GB). Delete unused media and try again.", "Storage limit reached (2 GB). Delete unused media and try again."],
  ["notJpeg", "The file is not a valid JPEG image", "The file is not a valid JPEG image"],
  ["notMp4Mov", "The file is not a valid MP4 or MOV video", "The file is not a valid MP4 or MOV video"],
  ["badExtension", "Extension .{ext} is not valid for {kind}", "Extension .mov is not valid for image"],
  ["invalidUpload", "Invalid upload request", "Invalid upload request"],
  ["invalidMediaRef", "Invalid media reference", "Invalid media reference"],
  ["missingDuration", "Missing video duration", "Missing video duration"],
  ["uploadNotFound", "Upload not found. Please upload the {kind} again.", "Upload not found. Please upload the image again."],
  ["couldNotVerify", "Could not verify the uploaded file. Please try again.", "Could not verify the uploaded file. Please try again."],
  ["mediaNotFound", "Media not found", "Media not found"],
  ["mediaAlreadyScheduled", "This post is already scheduled or published", "This post is already scheduled or published"],
  ["couldNotPrepareUpload", "Could not prepare the upload", "Could not prepare the upload"],
  ["couldNotSaveMedia", "Could not save the media", "Could not save the media"],
  ["couldNotDeleteMedia", "Could not delete the media", "Could not delete the media"],
  // Places / location
  ["typeTwoChars", "Type at least 2 characters", "Type at least 2 characters"],
  ["searchLimit", "Search is limited to 80 characters", "Search is limited to 80 characters"],
  ["invalidSearch", "Invalid search", "Invalid search"],
  ["invalidLocation", "Invalid location", "Invalid location"],
  // Account / auth
  ["invalidEmail", "Enter a valid email address", "Enter a valid email address"],
  ["nameTooLong", "Name is too long", "Name is too long"],
  ["notSignedIn", "Not signed in", "Not signed in"],
  ["notSignedIn", "Not signed in.", "Not signed in."],
  // AI assistant
  ["aiNotConfigured", "AI assistant is not configured", "AI assistant is not configured"],
  ["aiRateLimited", "You have used all {n} AI requests for this hour. Try again later.", "You have used all 30 AI requests for this hour. Try again later."],
  ["aiRefusal", "The AI could not help with this text. Try rewording it or changing the request.", "The AI could not help with this text. Try rewording it or changing the request."],
  ["aiEmpty", "The AI returned no usable suggestion. Try again.", "The AI returned no usable suggestion. Try again."],
  ["aiTruncated", "The AI ran out of room before finishing. Try a shorter text.", "The AI ran out of room before finishing. Try a shorter text."],
  ["aiUnexpected", "The AI returned an unexpected answer. Try again.", "The AI returned an unexpected answer. Try again."],
  ["aiCredits", "AI credits exhausted. Ask the owner to add credits to the OpenRouter account.", "AI credits exhausted. Ask the owner to add credits to the OpenRouter account."],
  ["aiBusy", "The AI service is busy right now. Wait a minute and try again.", "The AI service is busy right now. Wait a minute and try again."],
  ["aiTimeout", "The AI took too long to answer. Try again.", "The AI took too long to answer. Try again."],
  ["aiAuth", "The AI assistant could not sign in to the AI service. Ask the owner to check OPENROUTER_API_KEY.", "The AI assistant could not sign in to the AI service. Ask the owner to check OPENROUTER_API_KEY."],
  ["aiBadRequest", "The request could not be processed. Try shorter or simpler text.", "The request could not be processed. Try shorter or simpler text."],
  ["aiWrongLanguage", "The suggestions may not be in the language you expected. Check them before using, or change the AI output language in Settings.", "The suggestions may not be in the language you expected. Check them before using, or change the AI output language in Settings."],
  ["aiGeneric", "The AI assistant is unavailable right now. Try again later.", "The AI assistant is unavailable right now. Try again later."],
  ["aiUnsupportedChars", "Contains unsupported characters.", "Contains unsupported characters."],
  ["aiBriefFirst", "Write a short brief first.", "Write a short brief first."],
  ["aiCaptionFirst", "Write a caption first.", "Write a caption first."],
  ["aiLanguageFirst", "Enter a target language.", "Enter a target language."],
  ["aiChoosePlatform", "Choose a platform.", "Choose a platform."],
  // Post actions (notices / errors shown after a redirect)
  ["draftSaved", "Draft saved.", "Draft saved."],
  ["savedNotScheduled", "Saved as a draft, but not scheduled: {rest}", "Saved as a draft, but not scheduled: Pick a valid date and time."],
  ["savedNotPublished", "Saved, but not published: {rest}", "Saved, but not published: Post not found."],
  ["targetNotFound", "Target not found.", "Target not found."],
  ["postDeletedApp", "Post deleted from this app. Anything already published on the platforms was not removed.", "Post deleted from this app. Anything already published on the platforms was not removed."],
  ["duplicated", "Duplicated as a new draft. Review it, then save, schedule or publish.", "Duplicated as a new draft. Review it, then save, schedule or publish."],
  ["skippedOne", "1 account is no longer connected and was left out.", "1 account is no longer connected and was left out."],
  ["skippedMany", "{n} accounts are no longer connected and were left out.", "3 accounts are no longer connected and were left out."],
  ["missingVersion", "Missing post version. Reload the page.", "Missing post version. Reload the page."],
  ["invalidPost", "Invalid post", "Invalid post"],
  // Account deletion
  ["delReadWorkflow", "Could not read your workflow record ({code}).", "Could not read your workflow record (42P01)."],
  ["delReadCreds", "Could not read your credential records ({code}).", "Could not read your credential records (42P01)."],
  ["delN8n", "Could not remove everything from n8n, so nothing else was deleted. Try again. ({details})", "Could not remove everything from n8n, so nothing else was deleted. Try again. (a; b)"],
  ["delListMedia", "Could not list your media ({details}). Try again.", "Could not list your media (boom). Try again."],
  ["delMedia", "Could not delete your media ({details}). Try again.", "Could not delete your media (boom). Try again."],
  ["delData", "Could not delete your data ({code}). Try again.", "Could not delete your data (23503). Try again."],
  ["delLogin", "Could not delete your login. Try again.", "Could not delete your login. Try again."],
  // Client-side media handling
  ["fileTooLarge", "File is larger than {n} MB", "File is larger than 50 MB"],
  ["uploadFailed", "Upload failed. Please try again.", "Upload failed. Please try again."],
  ["couldNotReadVideo", "Could not read this video. Try an MP4 (H.264) file.", "Could not read this video. Try an MP4 (H.264) file."],
  ["couldNotProcessFile", "Could not process the file", "Could not process the file"],
  ["couldNotSaveFile", "Could not save the file", "Could not save the file"],
  ["couldNotLoadImagePad", "Could not load this image to pad it. Remove it and add it again.", "Could not load this image to pad it. Remove it and add it again."],
  ["notReadableImage", "This file is not an image the browser can read.", "This file is not an image the browser can read."],
  ["browserCannotProcess", "Your browser cannot process images.", "Your browser cannot process images."],
  ["imageStillLarge", "The image is still larger than 8 MB after compression.", "The image is still larger than 8 MB after compression."],
  // Account deletion and reconnect messages
  ["videoReconnect", "Reconnect this Page to allow video publishing", "Reconnect this Page to allow video publishing"],
  ["unknownOutcome", "We can't tell whether this was published. Check the platform.", "We can't tell whether this was published. Check the platform."],
];

const NUMERIC = new Set(["n", "now", "max", "w", "h", "s", "gb"]);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

interface Compiled { key: string; re: RegExp; names: string[] }
function compile(key: string, template: string): Compiled {
  const names: string[] = [];
  const src = template
    .split(/(\{\w+\})/)
    .map((part) => {
      const m = /^\{(\w+)\}$/.exec(part);
      if (!m) return escape(part);
      names.push(m[1]);
      return NUMERIC.has(m[1]) ? "(\\d+)" : m[1] === "unit" ? "(s|min)" : m[1] === "platform" ? "(Facebook|Instagram|Threads)" : m[1] === "kind" ? "(image|video)" : m[1] === "state" ? "(ready|processing)" : m[1] === "ext" ? "(\\w+)" : "([\\s\\S]+?)";
    })
    .join("");
  return { key, re: new RegExp(`^${src}$`), names };
}
const COMPILED = SERVER_MESSAGE_RULES.map(([key, tpl]) => compile(key, tpl));

function translateOne(t: Translate, text: string): string | null {
  for (const r of COMPILED) {
    const m = r.re.exec(text);
    if (!m) continue;
    const values: Record<string, string | number> = {};
    r.names.forEach((name, i) => {
      const raw = m[i + 1];
      if (name === "rest") values[name] = translateServerMessage(t, raw);
      else if (name === "notes") values[name] = raw.split("; ").map((n) => {
        const k = /^(\w+): ([\s\S]*)$/.exec(n);
        return k ? `${k[1]}: ${translateServerMessage(t, k[2])}` : translateServerMessage(t, n);
      }).join("; ");
      else values[name] = NUMERIC.has(name) ? Number(raw) : raw;
    });
    return t(r.key, values);
  }
  return null;
}

/** Translates a service/validator message (see the file comment). Unknown text is returned as is. */
export function translateServerMessage(t: Translate, text: string): string {
  if (!text) return text;
  const whole = translateOne(t, text);
  if (whole !== null) return whole;
  const sentences = text.split(/(?<=[.!?])\s+/);
  if (sentences.length < 2) return text;
  let changed = false;
  const out = sentences.map((s) => {
    const r = translateOne(t, s);
    if (r !== null) changed = true;
    return r ?? s;
  });
  return changed ? out.join(" ") : text;
}
