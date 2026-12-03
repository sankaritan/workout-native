// Strava Standard Tier developer API access requires a subscription.
// Keep the previous worker source in strava-sync-worker.js for a future integration.
export default {
  fetch() {
    return new Response("Strava sync is disabled.", { status: 410 });
  },
};
