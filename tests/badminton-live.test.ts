import { describe, expect, it } from 'vitest';
import {
  appendRally,
  createInitialBadmintonLiveDetail,
  MAX_BADMINTON_LIVE_JSON_BYTES,
  MAX_BADMINTON_RALLY_HISTORY,
  replayBadmintonLiveState,
  swapInitialTeamOrder,
  toggleInitialServerTeam,
  toggleSidesSwapped,
  undoLastRally,
  validateBadmintonLiveScoreDetail,
  type BadmintonLiveMatchValidationContext,
  type BadmintonLiveReplayContext,
} from '../src/shared/scoring/badminton-live.js';
import {
  AppError,
  type BadmintonLiveScoreDetail,
  type BadmintonTeamSide,
} from '../src/shared/types.js';

function captureAppError(fn: () => unknown): AppError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    return err as AppError;
  }
  throw new Error('Expected AppError to be thrown');
}

function buildDetailWithRallies(
  rallies: readonly BadmintonTeamSide[],
  opts?: {
    teamA?: readonly string[];
    teamB?: readonly string[];
    initialServerTeam?: BadmintonTeamSide;
    sidesSwapped?: boolean;
  },
): BadmintonLiveScoreDetail {
  let detail = createInitialBadmintonLiveDetail({
    teamA: opts?.teamA ?? ['a1', 'a2'],
    teamB: opts?.teamB ?? ['b1', 'b2'],
    initialServerTeam: opts?.initialServerTeam ?? 'A',
    sidesSwapped: opts?.sidesSwapped ?? false,
  });
  for (const winner of rallies) {
    detail = appendRally(detail, winner);
  }
  return detail;
}

describe('Badminton Live BWF Scoring Engine (badminton-live.ts)', () => {
  const doublesCtx: BadmintonLiveReplayContext = {
    format: 'doubles',
    targetScore: 21,
    scheduleMode: 'round_by_round',
  };

  const singlesCtx: BadmintonLiveReplayContext = {
    format: 'singles',
    targetScore: 21,
    scheduleMode: 'round_by_round',
  };

  describe('Doubles (2v2) BWF positioning & service rules', () => {
    it('tracks even=right, odd=left, swaps ONLY serving team on hold, and keeps both fixed on side-out', () => {
      let detail = createInitialBadmintonLiveDetail({
        teamA: ['a1', 'a2'],
        teamB: ['b1', 'b2'],
        initialServerTeam: 'A',
      });

      // 0-0: A serves from right (even). a1 (right) -> b1 (right)
      let state = replayBadmintonLiveState(detail, doublesCtx);
      expect(state).toMatchObject({
        scoreA: 0,
        scoreB: 0,
        servingTeam: 'A',
        serviceCourt: 'right',
        serverPlayerId: 'a1',
        receiverPlayerId: 'b1',
        teamAPositions: { right: 'a1', left: 'a2' },
        teamBPositions: { right: 'b1', left: 'b2' },
        leftTeam: 'A',
        rightTeam: 'B',
        isTargetReached: false,
      });

      // Rally 1: A wins on serve -> 1-0, Team A swaps, Team B fixed, odd=left -> a1 serves to b2
      detail = appendRally(detail, 'A', 1_700_000_001_000);
      expect(detail.startedAtMs).toBe(1_700_000_001_000);
      state = replayBadmintonLiveState(detail, doublesCtx);
      expect(state).toMatchObject({
        scoreA: 1,
        scoreB: 0,
        servingTeam: 'A',
        serviceCourt: 'left',
        serverPlayerId: 'a1',
        receiverPlayerId: 'b2',
        teamAPositions: { right: 'a2', left: 'a1' },
        teamBPositions: { right: 'b1', left: 'b2' },
      });

      // Rally 2: A wins on serve again -> 2-0, Team A swaps back, Team B fixed, even=right -> a1 serves to b1
      detail = appendRally(detail, 'A', 1_700_000_002_000);
      expect(detail.startedAtMs).toBe(1_700_000_001_000); // preserved first rally timestamp
      state = replayBadmintonLiveState(detail, doublesCtx);
      expect(state).toMatchObject({
        scoreA: 2,
        scoreB: 0,
        servingTeam: 'A',
        serviceCourt: 'right',
        serverPlayerId: 'a1',
        receiverPlayerId: 'b1',
        teamAPositions: { right: 'a1', left: 'a2' },
        teamBPositions: { right: 'b1', left: 'b2' },
      });

      // Rally 3: B wins (side-out) -> 2-1, NEITHER team swaps, B serves from left (1 is odd) -> b2 serves to a2
      detail = appendRally(detail, 'B');
      state = replayBadmintonLiveState(detail, doublesCtx);
      expect(state).toMatchObject({
        scoreA: 2,
        scoreB: 1,
        servingTeam: 'B',
        serviceCourt: 'left',
        serverPlayerId: 'b2',
        receiverPlayerId: 'a2',
        teamAPositions: { right: 'a1', left: 'a2' },
        teamBPositions: { right: 'b1', left: 'b2' },
      });

      // Rally 4: B wins on serve -> 2-2, Team B swaps, Team A fixed, even=right -> b2 serves to a1
      detail = appendRally(detail, 'B');
      state = replayBadmintonLiveState(detail, doublesCtx);
      expect(state).toMatchObject({
        scoreA: 2,
        scoreB: 2,
        servingTeam: 'B',
        serviceCourt: 'right',
        serverPlayerId: 'b2',
        receiverPlayerId: 'a1',
        teamAPositions: { right: 'a1', left: 'a2' },
        teamBPositions: { right: 'b2', left: 'b1' },
      });

      // Rally 5: A wins (side-out) -> 3-2, NEITHER team swaps, A serves from left (3 is odd) -> a2 serves to b1
      detail = appendRally(detail, 'A');
      state = replayBadmintonLiveState(detail, doublesCtx);
      expect(state).toMatchObject({
        scoreA: 3,
        scoreB: 2,
        servingTeam: 'A',
        serviceCourt: 'left',
        serverPlayerId: 'a2',
        receiverPlayerId: 'b1',
        teamAPositions: { right: 'a1', left: 'a2' },
        teamBPositions: { right: 'b2', left: 'b1' },
      });

      // Rally 6: A wins on serve -> 4-2, Team A swaps, Team B fixed, even=right -> a2 serves to b2
      detail = appendRally(detail, 'A');
      state = replayBadmintonLiveState(detail, doublesCtx);
      expect(state).toMatchObject({
        scoreA: 4,
        scoreB: 2,
        servingTeam: 'A',
        serviceCourt: 'right',
        serverPlayerId: 'a2',
        receiverPlayerId: 'b2',
        teamAPositions: { right: 'a2', left: 'a1' },
        teamBPositions: { right: 'b2', left: 'b1' },
      });
    });

    it('supports starting with Team B as initial server', () => {
      let detail = createInitialBadmintonLiveDetail({
        teamA: ['a1', 'a2'],
        teamB: ['b1', 'b2'],
        initialServerTeam: 'B',
      });

      let state = replayBadmintonLiveState(detail, doublesCtx);
      expect(state.servingTeam).toBe('B');
      expect(state.serviceCourt).toBe('right');
      expect(state.serverPlayerId).toBe('b1');
      expect(state.receiverPlayerId).toBe('a1');

      // B holds -> 0-1, Team B swaps, Team A fixed
      detail = appendRally(detail, 'B');
      state = replayBadmintonLiveState(detail, doublesCtx);
      expect(state.scoreA).toBe(0);
      expect(state.scoreB).toBe(1);
      expect(state.servingTeam).toBe('B');
      expect(state.serviceCourt).toBe('left');
      expect(state.serverPlayerId).toBe('b1');
      expect(state.receiverPlayerId).toBe('a2');
      expect(state.teamBPositions).toEqual({ right: 'b2', left: 'b1' });
      expect(state.teamAPositions).toEqual({ right: 'a1', left: 'a2' });
    });
  });

  describe('Singles (1v1) BWF positioning', () => {
    it('positions both players by servingScore parity (even=right, odd=left)', () => {
      let detail = createInitialBadmintonLiveDetail({
        teamA: ['pA'],
        teamB: ['pB'],
        initialServerTeam: 'A',
      });

      // 0-0: A serves, servingScore=0 (even) -> right
      let state = replayBadmintonLiveState(detail, singlesCtx);
      expect(state).toMatchObject({
        scoreA: 0,
        scoreB: 0,
        servingTeam: 'A',
        serviceCourt: 'right',
        serverPlayerId: 'pA',
        receiverPlayerId: 'pB',
        teamAPositions: { right: 'pA', left: null },
        teamBPositions: { right: 'pB', left: null },
      });

      // 1-0: A holds, servingScore=1 (odd) -> left
      detail = appendRally(detail, 'A');
      state = replayBadmintonLiveState(detail, singlesCtx);
      expect(state).toMatchObject({
        scoreA: 1,
        scoreB: 0,
        servingTeam: 'A',
        serviceCourt: 'left',
        serverPlayerId: 'pA',
        receiverPlayerId: 'pB',
        teamAPositions: { right: null, left: 'pA' },
        teamBPositions: { right: null, left: 'pB' },
      });

      // 1-1: B wins (side-out), servingScore=1 (odd) -> left
      detail = appendRally(detail, 'B');
      state = replayBadmintonLiveState(detail, singlesCtx);
      expect(state).toMatchObject({
        scoreA: 1,
        scoreB: 1,
        servingTeam: 'B',
        serviceCourt: 'left',
        serverPlayerId: 'pB',
        receiverPlayerId: 'pA',
        teamAPositions: { right: null, left: 'pA' },
        teamBPositions: { right: null, left: 'pB' },
      });

      // 1-2: B holds, servingScore=2 (even) -> right
      detail = appendRally(detail, 'B');
      state = replayBadmintonLiveState(detail, singlesCtx);
      expect(state).toMatchObject({
        scoreA: 1,
        scoreB: 2,
        servingTeam: 'B',
        serviceCourt: 'right',
        serverPlayerId: 'pB',
        receiverPlayerId: 'pA',
        teamAPositions: { right: 'pA', left: null },
        teamBPositions: { right: 'pB', left: null },
      });

      // 2-2: A wins (side-out), servingScore=2 (even) -> right
      detail = appendRally(detail, 'A');
      state = replayBadmintonLiveState(detail, singlesCtx);
      expect(state).toMatchObject({
        scoreA: 2,
        scoreB: 2,
        servingTeam: 'A',
        serviceCourt: 'right',
        serverPlayerId: 'pA',
        receiverPlayerId: 'pB',
        teamAPositions: { right: 'pA', left: null },
        teamBPositions: { right: 'pB', left: null },
      });
    });
  });

  describe('Unlimited Undo back to 0-0', () => {
    it('restores exact server, boxes, and scores step-by-step all the way back to 0-0', () => {
      const sequence: BadmintonTeamSide[] = [
        'A', 'A', 'B', 'B', 'B', 'A', 'B', 'A', 'A', 'A', 'B', 'A', 'B', 'B', 'A',
      ];
      let detail = createInitialBadmintonLiveDetail({
        teamA: ['a1', 'a2'],
        teamB: ['b1', 'b2'],
        initialServerTeam: 'B',
      });

      const historyStates = [replayBadmintonLiveState(detail, doublesCtx)];
      for (const winner of sequence) {
        detail = appendRally(detail, winner);
        historyStates.push(replayBadmintonLiveState(detail, doublesCtx));
      }

      // Simulate match having endedAtMs before undo
      detail = { ...detail, endedAtMs: 1_700_000_999_000 };

      for (let i = sequence.length - 1; i >= 0; i -= 1) {
        detail = undoLastRally(detail);
        expect(detail.endedAtMs).toBeNull();
        expect(detail.rallyHistory.length).toBe(i);
        expect(replayBadmintonLiveState(detail, doublesCtx)).toEqual(historyStates[i]);
      }

      // Exact 0-0 initial state restored
      const restored = replayBadmintonLiveState(detail, doublesCtx);
      expect(restored).toEqual(historyStates[0]);
      expect(restored.scoreA).toBe(0);
      expect(restored.scoreB).toBe(0);
      expect(restored.servingTeam).toBe('B');
      expect(restored.serverPlayerId).toBe('b1');
      expect(restored.receiverPlayerId).toBe('a1');
      expect(restored.teamAPositions).toEqual({ right: 'a1', left: 'a2' });
      expect(restored.teamBPositions).toEqual({ right: 'b1', left: 'b2' });

      // Extra undo at 0-0 is a safe no-op
      const extraUndo = undoLastRally(detail);
      expect(extraUndo.rallyHistory).toEqual([]);
      expect(replayBadmintonLiveState(extraUndo, doublesCtx)).toEqual(historyStates[0]);
    });
  });

  describe('Pre-serve swaps (swapInitialTeamOrder & toggleInitialServerTeam)', () => {
    it('allows swapping initial team player order and toggling initial server at 0-0', () => {
      let detail = createInitialBadmintonLiveDetail({
        teamA: ['a1', 'a2'],
        teamB: ['b1', 'b2'],
        initialServerTeam: 'A',
      });

      detail = swapInitialTeamOrder(detail, 'A');
      expect(detail.initialTeamA).toEqual(['a2', 'a1']);
      let state = replayBadmintonLiveState(detail, doublesCtx);
      expect(state.serverPlayerId).toBe('a2');
      expect(state.receiverPlayerId).toBe('b1');
      expect(state.teamAPositions).toEqual({ right: 'a2', left: 'a1' });

      detail = swapInitialTeamOrder(detail, 'B');
      expect(detail.initialTeamB).toEqual(['b2', 'b1']);
      state = replayBadmintonLiveState(detail, doublesCtx);
      expect(state.serverPlayerId).toBe('a2');
      expect(state.receiverPlayerId).toBe('b2');
      expect(state.teamBPositions).toEqual({ right: 'b2', left: 'b1' });

      detail = toggleInitialServerTeam(detail);
      expect(detail.initialServerTeam).toBe('B');
      state = replayBadmintonLiveState(detail, doublesCtx);
      expect(state.servingTeam).toBe('B');
      expect(state.serverPlayerId).toBe('b2');
      expect(state.receiverPlayerId).toBe('a2');

      detail = toggleInitialServerTeam(detail);
      expect(detail.initialServerTeam).toBe('A');
    });

    it('rejects swapInitialTeamOrder and toggleInitialServerTeam after first rally', () => {
      let detail = createInitialBadmintonLiveDetail({
        teamA: ['a1', 'a2'],
        teamB: ['b1', 'b2'],
      });
      detail = appendRally(detail, 'A');

      const errSwapA = captureAppError(() => swapInitialTeamOrder(detail, 'A'));
      expect(errSwapA.status).toBe(400);
      expect(errSwapA.code).toBe('VALIDATION_ERROR');

      const errSwapB = captureAppError(() => swapInitialTeamOrder(detail, 'B'));
      expect(errSwapB.status).toBe(400);
      expect(errSwapB.code).toBe('VALIDATION_ERROR');

      const errToggle = captureAppError(() => toggleInitialServerTeam(detail));
      expect(errToggle.status).toBe(400);
      expect(errToggle.code).toBe('VALIDATION_ERROR');
    });

    it('rejects swapInitialTeamOrder in singles format', () => {
      const detail = createInitialBadmintonLiveDetail({
        teamA: ['pA'],
        teamB: ['pB'],
      });
      const err = captureAppError(() => swapInitialTeamOrder(detail, 'A'));
      expect(err.status).toBe(400);
      expect(err.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('toggleSidesSwapped', () => {
    it('flips leftTeam/rightTeam without altering scores, service, or player boxes', () => {
      let detail = buildDetailWithRallies(['A', 'A', 'B', 'B', 'A']);
      const before = replayBadmintonLiveState(detail, doublesCtx);
      expect(before.leftTeam).toBe('A');
      expect(before.rightTeam).toBe('B');

      detail = toggleSidesSwapped(detail);
      const after = replayBadmintonLiveState(detail, doublesCtx);
      expect(after.leftTeam).toBe('B');
      expect(after.rightTeam).toBe('A');
      expect(after.scoreA).toBe(before.scoreA);
      expect(after.scoreB).toBe(before.scoreB);
      expect(after.servingTeam).toBe(before.servingTeam);
      expect(after.serviceCourt).toBe(before.serviceCourt);
      expect(after.serverPlayerId).toBe(before.serverPlayerId);
      expect(after.receiverPlayerId).toBe(before.receiverPlayerId);
      expect(after.teamAPositions).toEqual(before.teamAPositions);
      expect(after.teamBPositions).toEqual(before.teamBPositions);

      // Toggling again restores original sides
      detail = toggleSidesSwapped(detail);
      expect(replayBadmintonLiveState(detail, doublesCtx)).toEqual(before);
    });
  });

  describe('isTargetReached', () => {
    function ralliesForScore(scoreA: number, scoreB: number): BadmintonTeamSide[] {
      const rallies: BadmintonTeamSide[] = [];
      for (let i = 0; i < scoreA; i += 1) rallies.push('A');
      for (let i = 0; i < scoreB; i += 1) rallies.push('B');
      return rallies;
    }

    it('enforces standard BWF 21 with deuce win-by-2 and hard cap at 30', () => {
      const check = (a: number, b: number) =>
        replayBadmintonLiveState(buildDetailWithRallies(ralliesForScore(a, b)), doublesCtx)
          .isTargetReached;

      expect(check(20, 0)).toBe(false);
      expect(check(20, 19)).toBe(false);
      expect(check(21, 19)).toBe(true);
      expect(check(19, 21)).toBe(true);

      // Deuce requires lead of 2
      expect(check(21, 20)).toBe(false);
      expect(check(20, 21)).toBe(false);
      expect(check(22, 20)).toBe(true);
      expect(check(25, 24)).toBe(false);
      expect(check(26, 24)).toBe(true);
      expect(check(29, 28)).toBe(false);
      expect(check(29, 29)).toBe(false);

      // Cap at 30
      expect(check(30, 29)).toBe(true);
      expect(check(29, 30)).toBe(true);
    });

    it('handles custom targetScore (e.g., 15 and 11)', () => {
      const ctx15: BadmintonLiveReplayContext = {
        format: 'doubles',
        targetScore: 15,
        scheduleMode: 'round_by_round',
      };
      const check15 = (a: number, b: number) =>
        replayBadmintonLiveState(buildDetailWithRallies(ralliesForScore(a, b)), ctx15)
          .isTargetReached;

      expect(check15(14, 10)).toBe(false);
      expect(check15(14, 14)).toBe(false);
      expect(check15(15, 10)).toBe(true);
      expect(check15(15, 14)).toBe(true);
      expect(check15(12, 15)).toBe(true);

      const ctx11: BadmintonLiveReplayContext = {
        format: 'singles',
        targetScore: 11,
        scheduleMode: 'full_schedule',
      };
      expect(
        replayBadmintonLiveState(
          buildDetailWithRallies(ralliesForScore(10, 9), { teamA: ['pA'], teamB: ['pB'] }),
          ctx11,
        ).isTargetReached,
      ).toBe(false);
      expect(
        replayBadmintonLiveState(
          buildDetailWithRallies(ralliesForScore(11, 9), { teamA: ['pA'], teamB: ['pB'] }),
          ctx11,
        ).isTargetReached,
      ).toBe(true);
    });

    it('handles Americano and Mexicano sum mode (scoreA + scoreB >= targetScore)', () => {
      for (const scheduleMode of ['americano', 'mexicano'] as const) {
        const ctx: BadmintonLiveReplayContext = {
          format: 'doubles',
          targetScore: 21,
          scheduleMode,
        };
        const check = (a: number, b: number) =>
          replayBadmintonLiveState(buildDetailWithRallies(ralliesForScore(a, b)), ctx)
            .isTargetReached;

        expect(check(10, 10)).toBe(false);
        expect(check(11, 10)).toBe(true);
        expect(check(21, 0)).toBe(true);
        expect(check(15, 10)).toBe(true);
      }
    });
  });

  describe('validateBadmintonLiveScoreDetail security & schema checks', () => {
    const validDoublesCtx: BadmintonLiveMatchValidationContext = {
      format: 'doubles',
      teamA: ['a1', 'a2'],
      teamB: ['b1', 'b2'],
    };

    const validSinglesCtx: BadmintonLiveMatchValidationContext = {
      format: 'singles',
      teamA: ['a1'],
      teamB: ['b1'],
    };

    function validDoublesDetail(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        version: 1,
        kind: 'badminton_live',
        initialTeamA: ['a1', 'a2'],
        initialTeamB: ['b1', 'b2'],
        initialServerTeam: 'A',
        sidesSwapped: false,
        rallyHistory: ['A', 'B'],
        startedAtMs: 1_700_000_000_000,
        endedAtMs: null,
        revision: 1,
        ...overrides,
      };
    }

    it('accepts valid doubles (including swapped initial order) and singles details', () => {
      const normalized = validateBadmintonLiveScoreDetail(
        validDoublesDetail({
          initialTeamA: ['a2', 'a1'],
          initialTeamB: ['b2', 'b1'],
          rallyHistory: Array<BadmintonTeamSide>(MAX_BADMINTON_RALLY_HISTORY).fill('A'),
        }),
        validDoublesCtx,
      );
      expect(normalized.initialTeamA).toEqual(['a2', 'a1']);
      expect(normalized.rallyHistory).toHaveLength(MAX_BADMINTON_RALLY_HISTORY);

      const normalizedSingles = validateBadmintonLiveScoreDetail(
        {
          version: 1,
          kind: 'badminton_live',
          initialTeamA: ['a1'],
          initialTeamB: ['b1'],
          initialServerTeam: 'B',
          sidesSwapped: true,
          rallyHistory: [],
          startedAtMs: null,
          endedAtMs: null,
          revision: 0,
        },
        validSinglesCtx,
      );
      expect(normalizedSingles.initialTeamA).toEqual(['a1']);
      expect(normalizedSingles.initialTeamB).toEqual(['b1']);
    });

    it('rejects > 120 rallies in both validateBadmintonLiveScoreDetail and appendRally', () => {
      const tooMany = Array<BadmintonTeamSide>(MAX_BADMINTON_RALLY_HISTORY + 1).fill('A');
      const err = captureAppError(() =>
        validateBadmintonLiveScoreDetail(
          validDoublesDetail({ rallyHistory: tooMany }),
          validDoublesCtx,
        ),
      );
      expect(err.status).toBe(400);
      expect(err.code).toBe('VALIDATION_ERROR');

      const full = buildDetailWithRallies(
        Array<BadmintonTeamSide>(MAX_BADMINTON_RALLY_HISTORY).fill('A'),
      );
      const appendErr = captureAppError(() => appendRally(full, 'B'));
      expect(appendErr.status).toBe(400);
      expect(appendErr.code).toBe('VALIDATION_ERROR');
    });

    it('rejects payloads exceeding 8192 UTF-8 bytes', () => {
      const hugeA1 = 'a'.repeat(3000);
      const hugeA2 = 'b'.repeat(3000);
      const hugeB1 = 'c'.repeat(3000);
      const hugeB2 = 'd'.repeat(500);
      const payload = validDoublesDetail({
        initialTeamA: [hugeA1, hugeA2],
        initialTeamB: [hugeB1, hugeB2],
      });
      expect(Buffer.byteLength(JSON.stringify(payload), 'utf8')).toBeGreaterThan(
        MAX_BADMINTON_LIVE_JSON_BYTES,
      );

      const err = captureAppError(() =>
        validateBadmintonLiveScoreDetail(payload, {
          format: 'doubles',
          teamA: [hugeA1, hugeA2],
          teamB: [hugeB1, hugeB2],
        }),
      );
      expect(err.status).toBe(400);
      expect(err.code).toBe('VALIDATION_ERROR');
    });

    it('rejects prototype pollution keys (__proto__, constructor, prototype) and unknown keys', () => {
      const protoPayload = JSON.parse(
        JSON.stringify(validDoublesDetail()).replace('{', '{"__proto__":{"polluted":true},'),
      );
      const errProto = captureAppError(() =>
        validateBadmintonLiveScoreDetail(protoPayload, validDoublesCtx),
      );
      expect(errProto.status).toBe(400);
      expect(errProto.code).toBe('VALIDATION_ERROR');

      const ctorPayload = validDoublesDetail({ constructor: { prototype: {} } });
      const errCtor = captureAppError(() =>
        validateBadmintonLiveScoreDetail(ctorPayload, validDoublesCtx),
      );
      expect(errCtor.status).toBe(400);
      expect(errCtor.code).toBe('VALIDATION_ERROR');

      const prototypePayload = validDoublesDetail({ prototype: {} });
      const errPrototype = captureAppError(() =>
        validateBadmintonLiveScoreDetail(prototypePayload, validDoublesCtx),
      );
      expect(errPrototype.status).toBe(400);
      expect(errPrototype.code).toBe('VALIDATION_ERROR');

      const extraKeyPayload = validDoublesDetail({ extraField: 123 });
      const errExtra = captureAppError(() =>
        validateBadmintonLiveScoreDetail(extraKeyPayload, validDoublesCtx),
      );
      expect(errExtra.status).toBe(400);
      expect(errExtra.code).toBe('VALIDATION_ERROR');
    });

    it('rejects wrong player IDs, duplicate players, and mismatched format lengths', () => {
      // Wrong player ID on Team A
      expect(
        captureAppError(() =>
          validateBadmintonLiveScoreDetail(
            validDoublesDetail({ initialTeamA: ['a1', 'intruder'] }),
            validDoublesCtx,
          ),
        ).code,
      ).toBe('VALIDATION_ERROR');

      // Player swapped from Team B into Team A
      expect(
        captureAppError(() =>
          validateBadmintonLiveScoreDetail(
            validDoublesDetail({
              initialTeamA: ['a1', 'b1'],
              initialTeamB: ['a2', 'b2'],
            }),
            validDoublesCtx,
          ),
        ).code,
      ).toBe('VALIDATION_ERROR');

      // Duplicate player within same team
      expect(
        captureAppError(() =>
          validateBadmintonLiveScoreDetail(
            validDoublesDetail({ initialTeamA: ['a1', 'a1'] }),
            validDoublesCtx,
          ),
        ).code,
      ).toBe('VALIDATION_ERROR');

      // Cross-team duplicate even if match context were corrupted
      expect(
        captureAppError(() =>
          validateBadmintonLiveScoreDetail(
            validDoublesDetail({
              initialTeamA: ['a1', 'a2'],
              initialTeamB: ['a1', 'b2'],
            }),
            { format: 'doubles', teamA: ['a1', 'a2'], teamB: ['a1', 'b2'] },
          ),
        ).code,
      ).toBe('VALIDATION_ERROR');

      // Mismatched format length: singles array passed for doubles match
      expect(
        captureAppError(() =>
          validateBadmintonLiveScoreDetail(
            validDoublesDetail({ initialTeamA: ['a1'], initialTeamB: ['b1'] }),
            validDoublesCtx,
          ),
        ).code,
      ).toBe('VALIDATION_ERROR');

      // Mismatched format length: doubles array passed for singles match
      expect(
        captureAppError(() =>
          validateBadmintonLiveScoreDetail(
            validDoublesDetail({ initialTeamA: ['a1', 'a2'], initialTeamB: ['b1', 'b2'] }),
            validSinglesCtx,
          ),
        ).code,
      ).toBe('VALIDATION_ERROR');
    });

    it('rejects malformed fields (version, kind, rallyHistory entry, endedAtMs < startedAtMs, revision)', () => {
      expect(
        captureAppError(() =>
          validateBadmintonLiveScoreDetail(validDoublesDetail({ version: 2 }), validDoublesCtx),
        ).code,
      ).toBe('VALIDATION_ERROR');

      expect(
        captureAppError(() =>
          validateBadmintonLiveScoreDetail(
            validDoublesDetail({ kind: 'padel_live' }),
            validDoublesCtx,
          ),
        ).code,
      ).toBe('VALIDATION_ERROR');

      expect(
        captureAppError(() =>
          validateBadmintonLiveScoreDetail(
            validDoublesDetail({ rallyHistory: ['A', 'C'] }),
            validDoublesCtx,
          ),
        ).code,
      ).toBe('VALIDATION_ERROR');

      expect(
        captureAppError(() =>
          validateBadmintonLiveScoreDetail(
            validDoublesDetail({ startedAtMs: 5000, endedAtMs: 4000 }),
            validDoublesCtx,
          ),
        ).code,
      ).toBe('VALIDATION_ERROR');

      expect(
        captureAppError(() =>
          validateBadmintonLiveScoreDetail(validDoublesDetail({ revision: -1 }), validDoublesCtx),
        ).code,
      ).toBe('VALIDATION_ERROR');
    });
  });
});
