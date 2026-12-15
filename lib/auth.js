import GoogleProvider from "next-auth/providers/google";
import { query } from "./db";

// We use JWT sessions (a signed cookie) instead of a database adapter. On sign-in we
// upsert the user into OUR users table and put that row's id in the token. The id
// therefore comes from the server, never from the browser.
export const authOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    }),
  ],
  session: { strategy: "jwt", maxAge: 30 * 24 * 60 * 60 },
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    async jwt({ token, account, profile }) {
      if (account && profile) {
        // `account.providerAccountId` is Google's stable user id.
        const { rows } = await query(
          `INSERT INTO users (google_id, name, email, image) VALUES ($1,$2,$3,$4)
           ON CONFLICT (google_id) DO UPDATE SET name=EXCLUDED.name, email=EXCLUDED.email, image=EXCLUDED.image
           RETURNING id`,
          [account.providerAccountId, profile.name || null, profile.email || null, profile.picture || null]
        );
        token.uid = rows[0].id;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) session.user.id = token.uid;
      return session;
    },
  },
};
