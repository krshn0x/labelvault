use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::{self, get_associated_token_address, AssociatedToken},
    token::{self, Mint, Token, TokenAccount, Transfer},
};

declare_id!("5Gcnhh9acVyx2QTG9gtdG1gr4pLJhfTk7RR1wihH6cYn");

const BASIS_POINTS: u128 = 10_000;
const MATCHING_REVIEWERS: u64 = 2;
const MAX_REVIEWERS: u64 = 3;
const MAX_WINDOW: i64 = 30 * 24 * 60 * 60;
const REVIEW_WINDOW: i64 = 72 * 60 * 60;

#[program]
pub mod labelvault {
    use super::*;

    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        trainer_bps: u16,
        reviewer_bps: u16,
        treasury_bps: u16,
        buyback_bps: u16,
        approval_window_secs: i64,
        treasury_wallet: Pubkey,
        buyback_wallet: Pubkey,
    ) -> Result<()> {
        require_keys_neq!(
            treasury_wallet,
            Pubkey::default(),
            VaultError::InvalidWallet
        );
        require_keys_neq!(buyback_wallet, Pubkey::default(), VaultError::InvalidWallet);
        let shares = [trainer_bps, reviewer_bps, treasury_bps, buyback_bps];
        require!(
            shares.into_iter().map(u32::from).sum::<u32>() == BASIS_POINTS as u32,
            VaultError::InvalidShares
        );
        require!(trainer_bps != 0, VaultError::ZeroTrainerShare);
        require!(approval_window_secs > 0, VaultError::WindowNotPositive);
        require!(
            approval_window_secs <= MAX_WINDOW,
            VaultError::WindowTooLong
        );

        ctx.accounts.config.set_inner(Config {
            admin: ctx.accounts.admin.key(),
            trainer_bps,
            reviewer_bps,
            treasury_bps,
            buyback_bps,
            approval_window_secs,
            treasury_wallet,
            buyback_wallet,
            bump: ctx.bumps.config,
        });
        Ok(())
    }

    pub fn approve_reviewer(ctx: Context<ApproveReviewer>) -> Result<()> {
        ctx.accounts.reviewer_profile.set_inner(ReviewerProfile {
            reviewer: ctx.accounts.reviewer.key(),
            bump: ctx.bumps.reviewer_profile,
        });
        Ok(())
    }

    pub fn revoke_reviewer(_ctx: Context<RevokeReviewer>) -> Result<()> {
        Ok(())
    }

    // Both admins sign the handover, preventing accidental transfer to an inaccessible key.
    pub fn rotate_config(
        ctx: Context<RotateConfig>,
        treasury_wallet: Pubkey,
        buyback_wallet: Pubkey,
    ) -> Result<()> {
        require_keys_neq!(
            treasury_wallet,
            Pubkey::default(),
            VaultError::InvalidWallet
        );
        require_keys_neq!(buyback_wallet, Pubkey::default(), VaultError::InvalidWallet);
        ctx.accounts.config.admin = ctx.accounts.new_admin.key();
        ctx.accounts.config.treasury_wallet = treasury_wallet;
        ctx.accounts.config.buyback_wallet = buyback_wallet;
        Ok(())
    }

    pub fn approve_trainer(ctx: Context<ApproveTrainer>) -> Result<()> {
        require!(
            ctx.accounts.campaign.status == CampaignStatus::Open,
            VaultError::CampaignClosed
        );
        ctx.accounts.trainer_access.set_inner(TrainerAccess {
            campaign: ctx.accounts.campaign.key(),
            trainer: ctx.accounts.trainer.key(),
            bump: ctx.bumps.trainer_access,
        });
        Ok(())
    }

    pub fn revoke_trainer(_ctx: Context<RevokeTrainer>) -> Result<()> {
        Ok(())
    }

    pub fn expire_submission(ctx: Context<ExpireSubmission>) -> Result<()> {
        require!(
            ctx.accounts.submission.status == SubmissionStatus::AwaitingReview,
            VaultError::VerdictFinal
        );
        require!(
            Clock::get()?.unix_timestamp >= ctx.accounts.submission.window_end,
            VaultError::ReviewWindowOpen
        );
        let price = ctx.accounts.campaign.price;
        ctx.accounts.campaign.release(price)?;
        ctx.accounts.submission.status = SubmissionStatus::Expired;
        Ok(())
    }

    pub fn create_campaign(
        ctx: Context<CreateCampaign>,
        campaign_id: u64,
        trainer_reward: u64,
        task_count: u32,
    ) -> Result<()> {
        require!(trainer_reward != 0, VaultError::ZeroReward);
        require!(task_count != 0, VaultError::ZeroTasks);
        let a = ctx.accounts;
        let config = &a.config;
        let price = u64::try_from(
            (u128::from(trainer_reward) * BASIS_POINTS).div_ceil(u128::from(config.trainer_bps)),
        )
        .map_err(|_| VaultError::InsufficientFunds)?;
        let deposit = price
            .checked_mul(u64::from(task_count))
            .ok_or(VaultError::InsufficientFunds)?;
        require!(
            a.owner_token.amount >= deposit,
            VaultError::InsufficientFunds
        );
        let share = |bps: u16| {
            u64::try_from(u128::from(price) * u128::from(bps) / BASIS_POINTS)
                .map_err(|_| error!(VaultError::Arithmetic))
        };
        a.campaign.set_inner(Campaign {
            owner: a.owner.key(),
            mint: a.mint.key(),
            campaign_id,
            reward: trainer_reward,
            price,
            review_fee: share(config.reviewer_bps)? / MAX_REVIEWERS,
            treasury_share: share(config.treasury_bps)?,
            buyback_share: share(config.buyback_bps)?,
            approval_window_secs: config.approval_window_secs,
            task_count,
            submitted_count: 0,
            released: 0,
            status: CampaignStatus::Open,
            bump: ctx.bumps.campaign,
        });
        associated_token::create_idempotent(CpiContext::new(
            a.associated_token_program.key(),
            associated_token::Create {
                payer: a.owner.to_account_info(),
                associated_token: a.escrow.to_account_info(),
                authority: a.campaign.to_account_info(),
                mint: a.mint.to_account_info(),
                system_program: a.system_program.to_account_info(),
                token_program: a.token_program.to_account_info(),
            },
        ))?;
        token::transfer(
            CpiContext::new(
                a.token_program.key(),
                Transfer {
                    from: a.owner_token.to_account_info(),
                    to: a.escrow.to_account_info(),
                    authority: a.owner.to_account_info(),
                },
            ),
            deposit,
        )
    }

    pub fn submit_answer(
        ctx: Context<SubmitAnswer>,
        task_index: u32,
        answer_hash: [u8; 32],
    ) -> Result<()> {
        let a = ctx.accounts;
        require!(
            a.campaign.status == CampaignStatus::Open,
            VaultError::CampaignClosed
        );
        require!(
            task_index < a.campaign.task_count,
            VaultError::TaskOutOfRange
        );
        a.campaign.submitted_count = a
            .campaign
            .submitted_count
            .checked_add(1)
            .ok_or(VaultError::Arithmetic)?;
        a.submission.set_inner(Submission {
            campaign: a.campaign.key(),
            task_index,
            trainer: a.trainer.key(),
            answer_hash,
            status: SubmissionStatus::AwaitingReview,
            approvals: 0,
            rejections: 0,
            window_end: Clock::get()?
                .unix_timestamp
                .checked_add(REVIEW_WINDOW)
                .ok_or(VaultError::Arithmetic)?,
            reason_hash: [0; 32],
            bump: ctx.bumps.submission,
        });
        Ok(())
    }

    pub fn submit_review(
        ctx: Context<SubmitReview>,
        approve: bool,
        rating: u8,
        note_hash: [u8; 32],
    ) -> Result<()> {
        let a = ctx.accounts;
        let s = &mut a.submission;
        require_keys_neq!(s.trainer, a.reviewer.key(), VaultError::CannotReviewOwnWork);
        require_keys_neq!(
            a.campaign.owner,
            a.reviewer.key(),
            VaultError::CannotReviewOwnWork
        );
        require!((1..=5).contains(&rating), VaultError::InvalidRating);
        require!(
            s.status == SubmissionStatus::AwaitingReview,
            VaultError::VerdictFinal
        );
        require!(
            Clock::get()?.unix_timestamp < s.window_end,
            VaultError::ReviewWindowEnded
        );
        let votes = if approve {
            &mut s.approvals
        } else {
            &mut s.rejections
        };
        *votes = votes.checked_add(1).ok_or(VaultError::Arithmetic)?;
        if *votes == MATCHING_REVIEWERS as u8 {
            let campaign = &mut a.campaign;
            let fees = campaign
                .review_fee
                .checked_mul(MATCHING_REVIEWERS)
                .ok_or(VaultError::Arithmetic)?;
            let mut release = campaign
                .price
                .checked_sub(fees)
                .ok_or(VaultError::Arithmetic)?;
            if approve {
                s.status = SubmissionStatus::Accepted;
                s.window_end = Clock::get()?
                    .unix_timestamp
                    .checked_add(campaign.approval_window_secs)
                    .ok_or(VaultError::Arithmetic)?;
                release = release
                    .checked_sub(campaign.settlement_total()?)
                    .ok_or(VaultError::Arithmetic)?;
            } else {
                s.status = SubmissionStatus::RejectedByReviewers;
                release = campaign.price;
            }
            campaign.release(release)?;
        }
        a.review.set_inner(Review {
            submission: s.key(),
            reviewer: a.reviewer.key(),
            approve,
            rating,
            note_hash,
            fee_claimed: false,
            bump: ctx.bumps.review,
        });
        Ok(())
    }

    pub fn reject_submission(ctx: Context<RejectSubmission>, reason_hash: [u8; 32]) -> Result<()> {
        let a = ctx.accounts;
        require!(
            a.submission.status == SubmissionStatus::Accepted,
            VaultError::NotAccepted
        );
        require!(
            Clock::get()?.unix_timestamp < a.submission.window_end,
            VaultError::WindowEnded
        );
        let release = a
            .campaign
            .settlement_total()?
            .checked_add(
                a.campaign
                    .review_fee
                    .checked_mul(MATCHING_REVIEWERS)
                    .ok_or(VaultError::Arithmetic)?,
            )
            .ok_or(VaultError::Arithmetic)?;
        a.campaign.release(release)?;
        a.submission.status = SubmissionStatus::RejectedByOrganization;
        a.submission.reason_hash = reason_hash;
        Ok(())
    }

    pub fn settle_submission(ctx: Context<SettleSubmission>) -> Result<()> {
        let a = ctx.accounts;
        require!(
            a.submission.status != SubmissionStatus::Settled,
            VaultError::AlreadySettled
        );
        require!(
            a.submission.status == SubmissionStatus::Accepted,
            VaultError::NotAccepted
        );
        require!(
            Clock::get()?.unix_timestamp >= a.submission.window_end,
            VaultError::WindowOpen
        );
        for (payee, amount) in [
            (&a.trainer_token, a.campaign.reward),
            (&a.treasury_token, a.campaign.treasury_share),
            (&a.buyback_token, a.campaign.buyback_share),
        ] {
            pay(&a.campaign, &a.escrow, payee, &a.token_program, amount)?;
        }
        a.submission.status = SubmissionStatus::Settled;
        Ok(())
    }

    pub fn claim_review_fee(ctx: Context<ClaimReviewFee>) -> Result<()> {
        let a = ctx.accounts;
        require!(
            a.submission.status == SubmissionStatus::Settled,
            VaultError::VerdictPending
        );
        require!(a.review.approve, VaultError::NotMatchingReviewer);
        require!(!a.review.fee_claimed, VaultError::AlreadyClaimed);
        pay(
            &a.campaign,
            &a.escrow,
            &a.reviewer_token,
            &a.token_program,
            a.campaign.review_fee,
        )?;
        a.review.fee_claimed = true;
        Ok(())
    }

    pub fn close_campaign(ctx: Context<CloseCampaign>) -> Result<()> {
        let campaign = &mut ctx.accounts.campaign;
        require!(
            campaign.status == CampaignStatus::Open,
            VaultError::AlreadyClosed
        );
        let unsubmitted = campaign
            .task_count
            .checked_sub(campaign.submitted_count)
            .ok_or(VaultError::Arithmetic)?;
        let release = campaign
            .price
            .checked_mul(u64::from(unsubmitted))
            .ok_or(VaultError::Arithmetic)?;
        campaign.release(release)?;
        campaign.status = CampaignStatus::Closed;
        Ok(())
    }

    pub fn withdraw_released(ctx: Context<WithdrawReleased>) -> Result<()> {
        let a = ctx.accounts;
        let amount = a.campaign.released;
        require!(amount != 0, VaultError::NothingToWithdraw);
        pay(
            &a.campaign,
            &a.escrow,
            &a.owner_token,
            &a.token_program,
            amount,
        )?;
        a.campaign.released = 0;
        Ok(())
    }
}

fn pay<'info>(
    campaign: &Account<'info, Campaign>,
    escrow: &Account<'info, TokenAccount>,
    destination: &Account<'info, TokenAccount>,
    token_program: &Program<'info, Token>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    require_keys_neq!(escrow.key(), destination.key(), VaultError::EscrowIsPayee);
    let id = campaign.campaign_id.to_le_bytes();
    let bump = [campaign.bump];
    let seeds: &[&[u8]] = &[b"campaign", campaign.owner.as_ref(), &id, &bump];
    token::transfer(
        CpiContext::new_with_signer(
            token_program.key(),
            Transfer {
                from: escrow.to_account_info(),
                to: destination.to_account_info(),
                authority: campaign.to_account_info(),
            },
            &[seeds],
        ),
        amount,
    )
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub trainer_bps: u16,
    pub reviewer_bps: u16,
    pub treasury_bps: u16,
    pub buyback_bps: u16,
    pub approval_window_secs: i64,
    pub treasury_wallet: Pubkey,
    pub buyback_wallet: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct ReviewerProfile {
    pub reviewer: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct TrainerAccess {
    pub campaign: Pubkey,
    pub trainer: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Campaign {
    pub owner: Pubkey,
    pub mint: Pubkey,
    pub campaign_id: u64,
    pub reward: u64,
    pub price: u64,
    pub review_fee: u64,
    pub treasury_share: u64,
    pub buyback_share: u64,
    pub approval_window_secs: i64,
    pub task_count: u32,
    pub submitted_count: u32,
    pub released: u64,
    pub status: CampaignStatus,
    pub bump: u8,
}

impl Campaign {
    fn settlement_total(&self) -> Result<u64> {
        self.reward
            .checked_add(self.treasury_share)
            .and_then(|total| total.checked_add(self.buyback_share))
            .ok_or(error!(VaultError::Arithmetic))
    }

    fn release(&mut self, amount: u64) -> Result<()> {
        self.released = self
            .released
            .checked_add(amount)
            .ok_or(VaultError::Arithmetic)?;
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Submission {
    pub campaign: Pubkey,
    pub task_index: u32,
    pub trainer: Pubkey,
    pub answer_hash: [u8; 32],
    pub status: SubmissionStatus,
    pub approvals: u8,
    pub rejections: u8,
    pub window_end: i64,
    pub reason_hash: [u8; 32],
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Review {
    pub submission: Pubkey,
    pub reviewer: Pubkey,
    pub approve: bool,
    pub rating: u8,
    pub note_hash: [u8; 32],
    pub fee_claimed: bool,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum CampaignStatus {
    Open,
    Closed,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum SubmissionStatus {
    AwaitingReview,
    Accepted,
    RejectedByReviewers,
    RejectedByOrganization,
    Settled,
    Expired,
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    #[account(address = crate::ID, constraint = program.programdata_address()? == Some(program_data.key()) @ VaultError::NotAdmin)]
    pub program: Program<'info, crate::program::Labelvault>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ VaultError::NotAdmin)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RotateConfig<'info> {
    pub admin: Signer<'info>,
    pub new_admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin @ VaultError::NotAdmin)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct RevokeReviewer<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin @ VaultError::NotAdmin)]
    pub config: Account<'info, Config>,
    #[account(mut, close = admin, seeds = [b"reviewer", reviewer_profile.reviewer.as_ref()], bump = reviewer_profile.bump)]
    pub reviewer_profile: Account<'info, ReviewerProfile>,
}

#[derive(Accounts)]
pub struct ApproveTrainer<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [b"campaign", campaign.owner.as_ref(), &campaign.campaign_id.to_le_bytes()], bump = campaign.bump,
        has_one = owner @ VaultError::NotCampaignOwner)]
    pub campaign: Account<'info, Campaign>,
    /// CHECK: Used only as the approved trainer address and PDA seed.
    pub trainer: UncheckedAccount<'info>,
    #[account(init, payer = owner, space = 8 + TrainerAccess::INIT_SPACE,
        seeds = [b"trainer", campaign.key().as_ref(), trainer.key().as_ref()], bump)]
    pub trainer_access: Account<'info, TrainerAccess>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RevokeTrainer<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [b"campaign", campaign.owner.as_ref(), &campaign.campaign_id.to_le_bytes()], bump = campaign.bump,
        has_one = owner @ VaultError::NotCampaignOwner)]
    pub campaign: Account<'info, Campaign>,
    #[account(mut, close = owner, has_one = campaign,
        seeds = [b"trainer", campaign.key().as_ref(), trainer_access.trainer.as_ref()], bump = trainer_access.bump)]
    pub trainer_access: Account<'info, TrainerAccess>,
}

#[derive(Accounts)]
pub struct ExpireSubmission<'info> {
    pub caller: Signer<'info>,
    #[account(mut, seeds = [b"campaign", campaign.owner.as_ref(), &campaign.campaign_id.to_le_bytes()], bump = campaign.bump)]
    pub campaign: Account<'info, Campaign>,
    #[account(mut, has_one = campaign,
        seeds = [b"submission", campaign.key().as_ref(), &submission.task_index.to_le_bytes()], bump = submission.bump)]
    pub submission: Account<'info, Submission>,
}

#[derive(Accounts)]
pub struct ApproveReviewer<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin @ VaultError::NotAdmin)]
    pub config: Account<'info, Config>,
    /// CHECK: Any wallet address can be approved. This account is only a PDA seed.
    pub reviewer: UncheckedAccount<'info>,
    #[account(init, payer = admin, space = 8 + ReviewerProfile::INIT_SPACE,
        seeds = [b"reviewer", reviewer.key().as_ref()], bump)]
    pub reviewer_profile: Account<'info, ReviewerProfile>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(campaign_id: u64)]
pub struct CreateCampaign<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(owner = token::ID @ VaultError::UnsupportedToken,
        constraint = mint.freeze_authority.is_none() @ VaultError::FreezableMint)]
    pub mint: Account<'info, Mint>,
    #[account(init, payer = owner, space = 8 + Campaign::INIT_SPACE,
        seeds = [b"campaign", owner.key().as_ref(), &campaign_id.to_le_bytes()], bump)]
    pub campaign: Account<'info, Campaign>,
    /// CHECK: Address constrained here. The associated token program validates or creates it.
    #[account(mut, address = get_associated_token_address(&campaign.key(), &mint.key()))]
    pub escrow: UncheckedAccount<'info>,
    #[account(mut, token::mint = mint, token::authority = owner)]
    pub owner_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(task_index: u32)]
pub struct SubmitAnswer<'info> {
    #[account(mut)]
    pub trainer: Signer<'info>,
    #[account(mut, seeds = [b"campaign", campaign.owner.as_ref(), &campaign.campaign_id.to_le_bytes()], bump = campaign.bump)]
    pub campaign: Account<'info, Campaign>,
    #[account(seeds = [b"trainer", campaign.key().as_ref(), trainer.key().as_ref()], bump = trainer_access.bump,
        has_one = campaign, has_one = trainer)]
    pub trainer_access: Account<'info, TrainerAccess>,
    #[account(init, payer = trainer, space = 8 + Submission::INIT_SPACE,
        seeds = [b"submission", campaign.key().as_ref(), &task_index.to_le_bytes()], bump)]
    pub submission: Account<'info, Submission>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SubmitReview<'info> {
    #[account(mut)]
    pub reviewer: Signer<'info>,
    #[account(seeds = [b"reviewer", reviewer.key().as_ref()], bump = reviewer_profile.bump,
        has_one = reviewer @ VaultError::NotApprovedReviewer)]
    pub reviewer_profile: Account<'info, ReviewerProfile>,
    #[account(mut, seeds = [b"campaign", campaign.owner.as_ref(), &campaign.campaign_id.to_le_bytes()], bump = campaign.bump)]
    pub campaign: Account<'info, Campaign>,
    #[account(mut, has_one = campaign,
        seeds = [b"submission", campaign.key().as_ref(), &submission.task_index.to_le_bytes()], bump = submission.bump)]
    pub submission: Account<'info, Submission>,
    #[account(init, payer = reviewer, space = 8 + Review::INIT_SPACE,
        seeds = [b"review", submission.key().as_ref(), reviewer.key().as_ref()], bump)]
    pub review: Account<'info, Review>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RejectSubmission<'info> {
    pub owner: Signer<'info>,
    #[account(mut, has_one = owner @ VaultError::NotCampaignOwner,
        seeds = [b"campaign", campaign.owner.as_ref(), &campaign.campaign_id.to_le_bytes()], bump = campaign.bump)]
    pub campaign: Account<'info, Campaign>,
    #[account(mut, has_one = campaign,
        seeds = [b"submission", campaign.key().as_ref(), &submission.task_index.to_le_bytes()], bump = submission.bump)]
    pub submission: Account<'info, Submission>,
}

#[derive(Accounts)]
pub struct SettleSubmission<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [b"campaign", campaign.owner.as_ref(), &campaign.campaign_id.to_le_bytes()], bump = campaign.bump)]
    pub campaign: Box<Account<'info, Campaign>>,
    #[account(mut, has_one = campaign,
        seeds = [b"submission", campaign.key().as_ref(), &submission.task_index.to_le_bytes()], bump = submission.bump)]
    pub submission: Box<Account<'info, Submission>>,
    #[account(mut, address = get_associated_token_address(&campaign.key(), &campaign.mint),
        token::mint = campaign.mint, token::authority = campaign)]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(mut, dup, constraint = trainer_token.owner == submission.trainer && trainer_token.mint == campaign.mint
        @ VaultError::WrongTrainerAccount)]
    pub trainer_token: Box<Account<'info, TokenAccount>>,
    #[account(mut, dup, constraint = treasury_token.owner == config.treasury_wallet && treasury_token.mint == campaign.mint
        @ VaultError::WrongTreasuryAccount)]
    pub treasury_token: Box<Account<'info, TokenAccount>>,
    #[account(mut, dup, constraint = buyback_token.owner == config.buyback_wallet && buyback_token.mint == campaign.mint
        @ VaultError::WrongBuybackAccount)]
    pub buyback_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct ClaimReviewFee<'info> {
    #[account(mut)]
    pub reviewer: Signer<'info>,
    #[account(seeds = [b"campaign", campaign.owner.as_ref(), &campaign.campaign_id.to_le_bytes()], bump = campaign.bump)]
    pub campaign: Account<'info, Campaign>,
    #[account(has_one = campaign,
        seeds = [b"submission", campaign.key().as_ref(), &submission.task_index.to_le_bytes()], bump = submission.bump)]
    pub submission: Account<'info, Submission>,
    #[account(mut, has_one = submission, has_one = reviewer @ VaultError::NotReviewOwner,
        seeds = [b"review", submission.key().as_ref(), review.reviewer.as_ref()], bump = review.bump)]
    pub review: Account<'info, Review>,
    #[account(mut, address = get_associated_token_address(&campaign.key(), &campaign.mint),
        token::mint = campaign.mint, token::authority = campaign)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut, token::mint = campaign.mint, token::authority = reviewer)]
    pub reviewer_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CloseCampaign<'info> {
    pub owner: Signer<'info>,
    #[account(mut, has_one = owner @ VaultError::NotCampaignOwner,
        seeds = [b"campaign", campaign.owner.as_ref(), &campaign.campaign_id.to_le_bytes()], bump = campaign.bump)]
    pub campaign: Account<'info, Campaign>,
}

#[derive(Accounts)]
pub struct WithdrawReleased<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, has_one = owner @ VaultError::NotCampaignOwner,
        seeds = [b"campaign", campaign.owner.as_ref(), &campaign.campaign_id.to_le_bytes()], bump = campaign.bump)]
    pub campaign: Account<'info, Campaign>,
    #[account(mut, address = get_associated_token_address(&campaign.key(), &campaign.mint),
        token::mint = campaign.mint, token::authority = campaign)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut, token::mint = campaign.mint, token::authority = owner)]
    pub owner_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[error_code]
pub enum VaultError {
    #[msg("The four shares must add up to 10,000 basis points")]
    InvalidShares,
    #[msg("The trainer share must be positive")]
    ZeroTrainerShare,
    #[msg("The approval window must be positive")]
    WindowNotPositive,
    #[msg("The approval window cannot exceed 30 days")]
    WindowTooLong,
    #[msg("Only the admin can approve reviewers")]
    NotAdmin,
    #[msg("The trainer reward must be positive")]
    ZeroReward,
    #[msg("The task count must be positive")]
    ZeroTasks,
    #[msg("The funding account cannot cover the campaign deposit")]
    InsufficientFunds,
    #[msg("Only classic SPL Token mints are supported")]
    UnsupportedToken,
    #[msg("The campaign is closed")]
    CampaignClosed,
    #[msg("This task index is outside the campaign")]
    TaskOutOfRange,
    #[msg("Only an approved reviewer can review")]
    NotApprovedReviewer,
    #[msg("Trainers cannot review their own work")]
    CannotReviewOwnWork,
    #[msg("Review ratings must be between 1 and 5")]
    InvalidRating,
    #[msg("The reviewer verdict is already final")]
    VerdictFinal,
    #[msg("Only the campaign owner can take this action")]
    NotCampaignOwner,
    #[msg("The submission must be accepted")]
    NotAccepted,
    #[msg("The approval window has ended")]
    WindowEnded,
    #[msg("The approval window is still open")]
    WindowOpen,
    #[msg("The submission has already settled")]
    AlreadySettled,
    #[msg("The trainer token account has the wrong owner or mint")]
    WrongTrainerAccount,
    #[msg("The treasury token account has the wrong owner or mint")]
    WrongTreasuryAccount,
    #[msg("The buyback token account has the wrong owner or mint")]
    WrongBuybackAccount,
    #[msg("The reviewer verdict is still pending")]
    VerdictPending,
    #[msg("Only reviewers who match the final verdict earn a fee")]
    NotMatchingReviewer,
    #[msg("This review fee has already been claimed")]
    AlreadyClaimed,
    #[msg("Only the author of the review can claim its fee")]
    NotReviewOwner,
    #[msg("The campaign has already closed")]
    AlreadyClosed,
    #[msg("The campaign has no released funds to withdraw")]
    NothingToWithdraw,
    #[msg("The escrow account cannot receive its own payout")]
    EscrowIsPayee,
    #[msg("Arithmetic overflow")]
    Arithmetic,
    #[msg("Campaign mints must have no freeze authority")]
    FreezableMint,
    #[msg("Payout wallets cannot be the default address")]
    InvalidWallet,
    #[msg("The review window is still open")]
    ReviewWindowOpen,
    #[msg("The review deadline has passed")]
    ReviewWindowEnded,
}
