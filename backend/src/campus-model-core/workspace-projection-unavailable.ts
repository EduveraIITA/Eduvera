import { ServiceUnavailableException } from "@nestjs/common";

/** A canonical source revision exists but its retained Work projection does
 * not match. Direct owner actions still use their current domain authority. */
export class WorkspaceProjectionUnavailable extends ServiceUnavailableException {
  constructor(message: string) {
    super(message);
  }
}
