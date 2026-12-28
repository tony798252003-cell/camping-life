import { requireUser } from './_lib/auth.js';
import { campGroupTrips, readCampGroupEnv } from './_lib/campGroup.js';
import { withErrors } from './_lib/http.js';

export const config = { maxDuration: 30 };

const handler = withErrors(async (req: Request): Promise<Response> => {
    const { userId } = await requireUser(req);
    return campGroupTrips(req, userId, readCampGroupEnv());
});

export async function POST(req: Request): Promise<Response> {
    return handler(req);
}
