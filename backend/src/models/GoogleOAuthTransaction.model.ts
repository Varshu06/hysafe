import mongoose, { Document, Schema } from 'mongoose';

export type GoogleOAuthTransactionStatus =
  | 'pending'
  | 'processing'
  | 'onboarding'
  | 'linking'
  | 'completing'
  | 'completed'
  | 'consumed'
  | 'failed';

export type GoogleOAuthClientPlatform = 'web' | 'native';

export interface IGoogleOAuthTransaction extends Document {
  stateHash: string;
  pollingCredentialHash: string;
  encryptedCodeVerifier: string;
  nonce: string;
  clientPlatform: GoogleOAuthClientPlatform;
  status: GoogleOAuthTransactionStatus;
  expiresAt: Date;
  googleSub?: string;
  googleEmail?: string;
  googleName?: string;
  googlePicture?: string;
  linkTargetUserId?: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  failureCode?: string;
  consumedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const GoogleOAuthTransactionSchema = new Schema<IGoogleOAuthTransaction>(
  {
    stateHash: { type: String, required: true, unique: true },
    pollingCredentialHash: { type: String, required: true, unique: true },
    encryptedCodeVerifier: { type: String, required: true },
    nonce: { type: String, required: true },
    clientPlatform: { type: String, enum: ['web', 'native'], required: true },
    status: {
      type: String,
      enum: ['pending', 'processing', 'onboarding', 'linking', 'completing', 'completed', 'consumed', 'failed'],
      required: true,
      default: 'pending',
      index: true,
    },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
    googleSub: { type: String },
    googleEmail: { type: String, lowercase: true },
    googleName: { type: String },
    googlePicture: { type: String },
    linkTargetUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    failureCode: { type: String },
    consumedAt: { type: Date },
  },
  { timestamps: true }
);

export const GoogleOAuthTransaction = mongoose.model<IGoogleOAuthTransaction>(
  'GoogleOAuthTransaction',
  GoogleOAuthTransactionSchema
);
