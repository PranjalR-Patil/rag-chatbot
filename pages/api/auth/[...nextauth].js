import NextAuth from "next-auth";
import { authOptions } from "../../../lib/auth";

// NextAuth requires this exact file name ([...nextauth]). The starter's
// [...newAuth].js would not have worked because NextAuth reads req.query.nextauth.
export default NextAuth(authOptions);
