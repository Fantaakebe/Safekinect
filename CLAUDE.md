# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# SafeKinect

## What this project does
SafeKinect is an AI-powered babysitting matchmaking app, similar to Tinder and other matchmaking platforms, but built for connecting families with babysitters. It replaces conventional Facebook groups, where families and caregivers currently find each other informally, with a faster, safer, scam-free experience.

It's a two-sided platform:
- Families swipe to find babysitters they'd like to hire
- Babysitters swipe to find families they'd like to babysit for
- When both sides are interested, it's a match and they can connect

## Core features
- Swipe-based matching and filtering so families can find and vet trusted caregivers
- Caregiver verification to keep scams and unsafe users off the platform
- AI matching that suggests good fits for both sides
- Streamlined communication between matched families and babysitters

## Tech stack
- Mobile: React Native + Expo (Expo Router, TypeScript) in `mobile/` — see `mobile/AGENTS.md` for Expo rules
- Auth, database, chat: Supabase (Postgres + row-level security); migrations in `supabase/migrations/`
- Backend: Python FastAPI in `backend/` for matching logic and scam-message flagging
- Built with Claude Code

## Run commands
- Mobile: `cd mobile && npx expo start` · checks: `npm run typecheck && npm run lint`
- Backend: `cd backend && .venv/bin/uvicorn app.main:app --reload` · tests: `.venv/bin/pytest`
- Supabase setup steps: see README.md

## Conventions
- Handle all errors gracefully with user-friendly messages
- Treat safety and privacy of family and caregiver data as a top priority
- Never expose personal contact info until both sides have matched
- Mobile colors and fonts come only from `mobile/src/theme.ts`; use `Text` / `TextInput` from `@/components/Text` (lint enforces it) and `fontFamily: fonts.heading` for headings
