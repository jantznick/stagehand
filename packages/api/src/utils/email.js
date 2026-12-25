import { Resend } from 'resend';
import * as React from 'react';
import { PRODUCT_NAME } from 'product';
import { config } from '../config.js';

// Resend refuses to be created without a key
const resend = config.emailEnabled ? new Resend(process.env.RESEND_API_KEY) : null;
const from = process.env.EMAIL_FROM || `${PRODUCT_NAME} <onboarding@resend.dev>`;

export const sendEmail = async ({ to, subject, react }) => {
  // 1. Input validation
  if (!to || !subject || !react) {
    console.warn('Missing required email parameters:', { subject });
    return { success: false, error: 'Missing required email parameters: to, subject, or react' };
  }

  // 2. Without an email service nothing is sent; the caller goes on. The address and link are not logged.
  if (!resend) {
    console.warn(`Email is not configured (RESEND_API_KEY): "${subject}" was not sent.`);
    return { success: false, error: 'Email service not configured.' };
  }

  try {
    const { data, error } = await resend.emails.send({
      from,
      to,
      subject,
      react,
    });

    if (error) {
      console.error('Resend API error sending email:', error);
      // 5. Consistent return structure (already in place)
      return { success: false, error: error.message || 'Unknown Resend API error' };
    }

    console.log('Email sent successfully:', data);
    return { success: true, data };
  } catch (error) {
    // 4. Enhance logging in catch block
    console.error('An unexpected error occurred while sending email to:', to, 'Subject:', subject, error);
    if (error.stack) {
      console.error('Stack trace:', error.stack);
    }
    return { success: false, error: error.message || 'An unexpected error occurred' };
  }
};