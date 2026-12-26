"use client";

// My rankings (/rankings/me): the signed-in player's own rankings page, found
// from their account (GET /api/v1/account, the oldest linked player record, as
// the rankings routes take it). It shows even while they're off public
// leaderboards, with their appeals and the switch to turn public leaderboards
// on. Signed out, without an account, or with no player linked yet, it says
// what to do instead. The account read is filed under the person it was made
// for, so a late answer for someone signed in before never opens their page.

import Link from "next/link";
import { useEffect, useState } from "react";
import { accountClient, type AccountCall } from "@runout/api/account-client";
import type { GetAccountReply } from "@runout/api/account-contract";
import { signInKey, signInNow, useSignIn } from "@/lib/account-token";
import { MY_RANKINGS_PATH, MY_RANKINGS_WORDS, myRankingsView } from "@/lib/my-rankings";
import { Page } from "./common";
import Profile from "./profile";

export default function MyRankings() {
  const signIn = useSignIn();
  const who = signInKey(signIn);
  const [answers, setAnswers] = useState<Record<string, AccountCall<GetAccountReply>>>({});
  const [tries, setTries] = useState(0);

  useEffect(() => {
    // The key and the token come from one read, so an answer is filed under the person who asked.
    const now = signInNow();
    if (now.kind !== "in") return;
    const asked = signInKey(now);
    let live = true;
    accountClient(now.token)
      .get()
      .then((r) => {
        if (live) setAnswers((a) => ({ ...a, [asked]: r }));
      });
    return () => {
      live = false;
    };
  }, [who, tries]);

  if (signIn.kind === "loading") return <Page eyebrow="My rankings" title="Loading">{null}</Page>;
  if (signIn.kind === "off") {
    return (
      <Page eyebrow="My rankings" title="My rankings">
        <p className="banner" role="status">
          Accounts aren&apos;t switched on here yet, so your rankings page can&apos;t open.
        </p>
      </Page>
    );
  }
  if (signIn.kind === "signed-out") {
    return (
      <Page eyebrow="My rankings" title={MY_RANKINGS_WORDS.signedOut}>
        <p className="small">{MY_RANKINGS_WORDS.why}</p>
        <Link className="btn primary" href={`/account/sign-in?next=${encodeURIComponent(MY_RANKINGS_PATH)}`} style={{ justifySelf: "start" }}>
          Sign in
        </Link>
      </Page>
    );
  }
  const answer = answers[who];
  if (!answer) return <Page eyebrow="My rankings" title="Finding your rankings">{null}</Page>;
  const view = myRankingsView(answer);
  switch (view.kind) {
    case "player":
      // Keyed on the person: someone else signing in starts the page again.
      return <Profile key={`${who}|${view.playerId}`} playerId={view.playerId} own />;
    case "signed-out":
      return (
        <Page eyebrow="My rankings" title={MY_RANKINGS_WORDS.signedOut}>
          <p className="small">{MY_RANKINGS_WORDS.why}</p>
          <Link className="btn primary" href={`/account/sign-in?next=${encodeURIComponent(MY_RANKINGS_PATH)}`} style={{ justifySelf: "start" }}>
            Sign in
          </Link>
        </Page>
      );
    case "no-account":
      return (
        <Page eyebrow="My rankings" title={MY_RANKINGS_WORDS.noAccount}>
          <p className="small">{MY_RANKINGS_WORDS.why}</p>
          <Link className="btn primary" href="/account" style={{ justifySelf: "start" }}>
            Go to your account
          </Link>
        </Page>
      );
    case "none":
      return (
        <Page eyebrow="My rankings" title={MY_RANKINGS_WORDS.none}>
          <p className="banner" role="status">
            {MY_RANKINGS_WORDS.noneBody}
          </p>
          <Link className="btn primary" href="/account" style={{ justifySelf: "start" }}>
            Link a player record
          </Link>
        </Page>
      );
    case "error":
      return (
        <Page eyebrow="My rankings" title="Couldn't find your rankings">
          <p className="banner warn" role="alert">
            {view.message}
          </p>
          <button type="button" className="btn" style={{ justifySelf: "start" }} onClick={() => setTries((n) => n + 1)}>
            Try again
          </button>
        </Page>
      );
  }
}
