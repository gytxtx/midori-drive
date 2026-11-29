/**
 * Upper bound for one bulk directory action.
 *
 * Matches the batch size accepted by the move endpoint (`/api/private/move`), so selection-driven
 * actions stay consistent: anything above this is rejected with an explanation instead of fanning
 * out an unbounded number of requests at the single `DRIVE_STATE` Durable Object.
 */
export const MAX_BULK_ACTIONS = 100;
