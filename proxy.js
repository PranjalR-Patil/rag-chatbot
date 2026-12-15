import { withAuth } from "next-auth/middleware";

// First line of defence for PAGES: signed-out visitors are redirected to /login.
// (API routes do their own check with requireUser() - middleware is never the only guard.)
export default withAuth({ pages: { signIn: "/login" } });

export const config = { matcher: ["/", "/documents", "/chat/:path*"] };
