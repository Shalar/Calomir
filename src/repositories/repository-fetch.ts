/**
 * Purpose: The injection token that replaces fetch for gemstone repository requests (tests).
 * Public APIs: REPOSITORY_FETCH
 * Dependencies: none
 * Notes: Unset in production, so @diademwom/repo-client uses the global fetch.
 */
export const REPOSITORY_FETCH = Symbol("RepositoryFetch");
