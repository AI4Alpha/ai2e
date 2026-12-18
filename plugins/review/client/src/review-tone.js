// Tab dot of the review panel (Linear A4A-2187 style): blue = a review is waiting that was submitted after the last look;
// nothing once seen. Computed from the existing list method of the Remote.

const { isHumanReview } = require('./risk-view');

/** Submission time (epoch ms) of the latest round of one review summary, or 0. */
function submittedTime(review) {
  const at = review && typeof review.submittedAt === 'string' ? Date.parse(review.submittedAt) : NaN;
  return Number.isFinite(at) ? at : 0;
}

function reviewTone(reviews, seenMs) {
  return (Array.isArray(reviews) ? reviews : []).some((review) => review && review.status === 'pending' && isHumanReview(review) && submittedTime(review) > seenMs) ? 'blue' : '';
}

/**
 * Poll of one conversation's workspace through a session-scoped API: { workspaceId, tone(seenMs) } for the tab dot controller,
 * or null when the conversation belongs to no workspace. Throws on any other failure so the previous dot stays.
 */
async function pollReviews(scoped) {
  const outcome = await scoped.listReviews({ status: 'pending' });
  if (!outcome.ok) {
    if (outcome.error.code === 'WORKSPACE_UNRESOLVED') return null;
    throw new Error(outcome.error.code);
  }
  const reviews = outcome.value.reviews || [];
  const first = (outcome.value.workspaces || [])[0];
  return { workspaceId: first && typeof first.id === 'string' ? first.id : '', tone: async (seenMs) => reviewTone(reviews, seenMs) };
}

module.exports = { submittedTime, reviewTone, pollReviews };
