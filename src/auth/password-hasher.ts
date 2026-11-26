/**
 * Purpose: Hashes and verifies local account passwords.
 * Responsibilities: argon2id hashing with library defaults, plus a dummy verify for unknown users.
 * Public APIs: PasswordHasher
 * Dependencies: argon2
 * Notes: verifyAgainstDummy() keeps response time similar whether or not a username exists.
 */
import { Injectable } from "@nestjs/common";
import argon2 from "argon2";

@Injectable()
export class PasswordHasher {
  private dummyHash: Promise<string> | undefined;

  public async hash(password: string): Promise<string> {
    return argon2.hash(password, { type: argon2.argon2id });
  }

  public async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  public async verifyAgainstDummy(password: string): Promise<void> {
    this.dummyHash ??= this.hash("calomir-dummy-password-for-timing");
    await this.verify(await this.dummyHash, password);
  }
}
