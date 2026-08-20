import prisma from "../lib/prisma.js";
import { Role } from "../../../shared/index.js";
import { isLastTierApproverForVenue } from "../lib/venueHelpers.js";

const ALLOWED_DOMAIN = "iiml.ac.in";

/**
 * Authenticate requests via session token (user id) in Authorization header
 * or x-session-token. Roles are always read from the database.
 */
export async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    const sessionToken =
      req.headers["x-session-token"] ||
      (authHeader && authHeader.split(" ")[1]);

    if (!sessionToken) {
      return res
        .status(401)
        .json({ error: "Authentication required. No session token provided." });
    }

    const user = await prisma.user.findUnique({
      where: { id: sessionToken },
      select: {
        id: true,
        email: true,
        role: true,
        name: true,
        approverTier: true,
      },
    });

    if (!user) {
      return res
        .status(401)
        .json({ error: "Invalid or expired session token." });
    }

    const emailDomain = user.email.split("@")[1];
    if (emailDomain !== ALLOWED_DOMAIN) {
      return res.status(403).json({
        error: `Access restricted to institutional accounts (@${ALLOWED_DOMAIN}) only.`,
      });
    }

    req.user = user;
    next();
  } catch (error) {
    console.error("Auth Middleware Error:", error);
    return res
      .status(500)
      .json({ error: "Internal server authentication error." });
  }
}

/** RBAC middleware — allowedRoles must be Role enum values from shared/. */
export function requireRole(allowedRoles = []) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "User not authenticated." });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: "Forbidden: You do not have permission to access this resource.",
      });
    }

    next();
  };
}

export const requireAdmin = requireRole([Role.ADMIN]);

/**
 * Venue blocking access (new feature): an ADMIN may block any venue. An
 * APPROVER may block a venue only when they are the approver for the LAST
 * (highest-tier) step of that specific venue's approval chain — i.e. the
 * final sign-off for that venue type, not just any approver. Resolved from
 * :id (createVenueBlock) or the block's own venueId (removeVenueBlock).
 * Server-enforced per AGENTS.md rule 4 — never trust a role claim from the
 * client.
 */
export async function requireVenueBlockAccess(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: "User not authenticated." });
    }
    if (req.user.role !== Role.ADMIN && req.user.role !== Role.APPROVER) {
      return res.status(403).json({
        error: "Forbidden: You do not have permission to access this resource.",
      });
    }

    let venueId = req.params.id;
    if (!venueId && req.params.blockId) {
      const block = await prisma.venueBlock.findUnique({
        where: { id: req.params.blockId },
        select: { venueId: true },
      });
      if (!block) {
        return res.status(404).json({ error: "Venue block not found." });
      }
      venueId = block.venueId;
    }

    const allowed = await isLastTierApproverForVenue(venueId, req.user);
    if (!allowed) {
      return res.status(403).json({
        error: "Only the last-tier approver for this venue's approval chain (or an Admin) can block it.",
      });
    }

    next();
  } catch (error) {
    console.error("requireVenueBlockAccess Error:", error);
    return res.status(500).json({ error: "Internal server authorization error." });
  }
}