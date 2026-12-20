import { HealthController } from './health.controller';
import { DatabaseService } from '../modules/database/database.service';

describe('HealthController', () => {
  describe('live', () => {
    it('returns the liveness status', () => {
      const ready = jest.fn();
      const controller = new HealthController({ ready } as unknown as DatabaseService);

      expect(controller.live()).toStrictEqual({ status: 'ok' });
      expect(ready).not.toHaveBeenCalled();
    });
  });

  it('reports healthy readiness and sanitized dependency failure', async () => {
    const ready = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const controller = new HealthController({ ready } as unknown as DatabaseService);
    await expect(controller.ready()).resolves.toStrictEqual({ status: 'ok' });
    await expect(controller.ready()).rejects.toMatchObject({
      status: 503, response: { status: 'unavailable' },
    });
  });
});
