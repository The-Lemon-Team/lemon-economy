import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { normalizeRealm, RealmContext } from './realm-context';

/**
 * Binds every HTTP request (?realm=sandbox or x-economy-realm: sandbox) to an isolated AsyncLocalStorage realm
 * so queries execute inside either `public` or `sandbox` PostgreSQL schema without risking a missing WHERE clause.
 */
@Injectable()
export class RealmInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest();
    const rawRealm = req?.query?.realm ?? req?.headers?.['x-economy-realm'];
    const realm = normalizeRealm(rawRealm);

    return new Observable((subscriber) => {
      let innerSub: { unsubscribe(): void } | undefined;
      RealmContext.run(realm, () => {
        innerSub = next.handle().subscribe({
          next: (val) => subscriber.next(val),
          error: (err) => subscriber.error(err),
          complete: () => subscriber.complete(),
        });
      });
      return () => innerSub?.unsubscribe();
    });
  }
}
