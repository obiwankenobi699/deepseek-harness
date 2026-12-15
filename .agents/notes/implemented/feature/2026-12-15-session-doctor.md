# Agent Note: Offline session diagnostics

Status: implemented

English | [中文](2026-12-15-session-doctor.zh.md)

## Problem

Resuming an interrupted JSONL session can truncate an incomplete write and append closing events. Contributors need to identify likely recovery work before changing the only copy of a log.

## Decision

The [session doctor](../../../../docs/development.md) reads the stored prefix through the JSONL backend and computes recovery events in memory. It reports counts and fixed guidance because parser errors can include private data.

## Alternatives considered

**Normal resume** can change the evidence. Even read-only inspection returns a balanced history that hides which events recovery supplied.

**A separate JSONL parser** would have to reproduce frame checks, packed event decoding and the distinction between committed corruption and an incomplete tail.

## Consequences

The command works with the checkout's storage format. A readable prefix does not establish that all plugins can replay the session. The command reads the log into memory and requires a stopped writer.
