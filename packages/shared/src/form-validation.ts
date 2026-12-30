import { z } from 'zod';

export const accountEmailSchema = z.email().max(254);
