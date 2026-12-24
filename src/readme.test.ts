import { AuthError, ForbiddenError, session, test, assert, equal, throws } from "@elements/app";
import { authorize, configure } from "./configure";
import { StoreOrdersAction } from "./models";

/* The roles each user holds, as an app's users table has them. */
const ROLES = new Map<string, string[]>();

/*
 * A stand-in for `@elements/auth`, which this package does not import.
 * requireUser throws an AuthError when nobody is signed in. requireRoles
 * does too, and throws a ForbiddenError when the signed-in user lacks a
 * role, as the package's does.
 */
const auth = {
  requireUser(): void {
    if (!session.isLoggedIn()) {
      throw new AuthError();
    }
  },

  requireRoles(roles: string[]): void {
    auth.requireUser();

    const held = ROLES.get(session.userId()) ?? [];

    if (!roles.every((role) => held.includes(role))) {
      throw new ForbiddenError();
    }
  },
};

/* The authorize hook of the README's Setup, as it is written there. */
function readmeAuthorize(action: StoreOrdersAction): boolean {
  switch (action) {
    case StoreOrdersAction.Shop:
      return true;

    case StoreOrdersAction.ReadOwn:
      auth.requireUser();

      return true;

    case StoreOrdersAction.Read:
    case StoreOrdersAction.Fulfill:
    case StoreOrdersAction.Refund:
      auth.requireRoles(["staff"]);

      return true;

    case StoreOrdersAction.ManageSettings:
      auth.requireRoles(["owner"]);

      return true;

    default:
      return false;
  }
}

const STAFF = [StoreOrdersAction.Read, StoreOrdersAction.Fulfill, StoreOrdersAction.Refund];

function signIn(roles: string[]): void {
  const userId = crypto.randomUUID();

  ROLES.set(userId, roles);
  session.login(userId);
}

/* Whether the example allows an action for the session that is signed in. */
function allowed(action: StoreOrdersAction): boolean {
  try {
    authorize(action);
  } catch {
    return false;
  }

  return true;
}

test("the readme's authorize example", () => {
  test("nobody is refused every action but Shop", () => {
    configure({}, { authorize: readmeAuthorize });

    for (const action of [StoreOrdersAction.ReadOwn, ...STAFF, StoreOrdersAction.ManageSettings]) {
      assert(throws(() => authorize(action)) instanceof AuthError, StoreOrdersAction[action]);
    }

    authorize(StoreOrdersAction.Shop);
  });

  test("a signed-in user with no role reads their own orders, and is refused the merchant's actions", () => {
    configure({}, { authorize: readmeAuthorize });
    signIn([]);

    for (const action of [...STAFF, StoreOrdersAction.ManageSettings]) {
      assert(throws(() => authorize(action)) instanceof ForbiddenError, StoreOrdersAction[action]);
    }

    authorize(StoreOrdersAction.Shop);
    authorize(StoreOrdersAction.ReadOwn);
  });

  test("staff are allowed the orders and refused the settings, which the owner is allowed", () => {
    configure({}, { authorize: readmeAuthorize });
    signIn(["staff"]);

    equal(allowed(StoreOrdersAction.Read), true);
    equal(allowed(StoreOrdersAction.Fulfill), true);
    equal(allowed(StoreOrdersAction.Refund), true);
    equal(allowed(StoreOrdersAction.ManageSettings), false);

    signIn(["owner"]);

    equal(allowed(StoreOrdersAction.ManageSettings), true);
    equal(allowed(StoreOrdersAction.Read), false);
    equal(allowed(StoreOrdersAction.Fulfill), false);
    equal(allowed(StoreOrdersAction.Refund), false);
    equal(readmeAuthorize(99 as StoreOrdersAction), false);
    assert(throws(() => authorize(99 as StoreOrdersAction)) instanceof ForbiddenError);
  });
});
