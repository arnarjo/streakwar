// Imports are paused until the owner-only activity flow is verified with Strava.
Deno.serve(() => new Response('Strava imports are currently unavailable.', { status: 503 }));
