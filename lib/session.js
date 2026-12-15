import { getServerSession } from "next-auth/next";
import { authOptions } from "./auth";
import { HttpError } from "./errors";

// Call at the top of EVERY protected API route. The user id returned here comes from
// the verified, signed session cookie - request bodies are never trusted for identity.
export async function requireUser(req, res) {
  const session = await getServerSession(req, res, authOptions);
  if (!session || !session.user || !session.user.id) throw new HttpError(401, "Please sign in.");
  return session.user; // { id, name, email, image }
}
