import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import connectToDatabase from "../../lib/mongodb";
import UserLogin from "../../models/userLogin";
import {
  clearAdminSessionCookie,
  setAdminSessionCookie,
  signAccessToken,
  signedInUser,
  startAdminSession,
} from "../../lib/adminSessions";

export async function POST(req) {
  try {
    await connectToDatabase();

    const { userEmail, userPassword } = await req.json();

    if (!userEmail || !userPassword) {
      return NextResponse.json(
        { message: "Email and password required" },
        { status: 400 }
      );
    }

    const user = await UserLogin.findOne({ userEmail });
    if (!user) {
      return NextResponse.json(
        { message: "Invalid credentials" },
        { status: 401 }
      );
    }

    const isPasswordValid = await bcrypt.compare(
      userPassword,
      user.userPassword
    );

    if (!isPasswordValid) {
      return NextResponse.json(
        { message: "Invalid credentials" },
        { status: 401 }
      );
    }

    // Admins stay signed in on this browser until they sign out: the session
    // cookie lets the admin console renew the token whenever it runs out.
    let sessionSecret = null;
    if (user.userType === "Admin") {
      try {
        sessionSecret = await startAdminSession(user, req);
      } catch (error) {
        // Still signed in, for the token's own lifetime.
        console.error("Admin session could not be started:", error);
      }
    }

    const response = NextResponse.json(
      {
        message: "Login successful",
        token: signAccessToken(user),
        user: signedInUser(user),
        ...(sessionSecret ? { renewable: true } : {}),
      },
      { status: 200 }
    );

    if (sessionSecret) {
      setAdminSessionCookie(response, req, sessionSecret);
    } else {
      // Any admin session left on this browser is not this sign-in's.
      clearAdminSessionCookie(response, req);
    }

    return response;
  } catch (error) {
    console.error("Login error:", error);
    return NextResponse.json({ message: "Server error" }, { status: 500 });
  }
}
