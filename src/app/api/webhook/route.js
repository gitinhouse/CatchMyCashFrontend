import { NextResponse } from 'next/server';
import { sendEmailTwilio } from '../../lib/sendgrid';
import connectToDatabase from '../../lib/mongodb';
import UserDetails from '../../models/userDetails';
import UserProperty from '../../models/userProperty';
import UserCases from '../../models/userCases';
import mongoose from 'mongoose';
import { testRunIdFrom } from '../../lib/testSubmissions/config';
import { divertTestReport } from '../../lib/testSubmissions/notifications';

export async function POST(req) {
  try {
    const body = await req.json();

    // A report on an admin test submission (Admin → Test Submissions) is
    // recorded against that test and goes no further: the claimant is not
    // emailed and no case is updated.
    if (testRunIdFrom(body)) {
      await connectToDatabase();
      const diverted = await divertTestReport(body);
      return NextResponse.json(diverted.body, { status: diverted.status });
    }

    const {
      userId, subject, errorMessage, properties,
      status, error_type, error_code, retryable, retry_exhausted,
      process: processName, claim_id, task_id,
    } = body; // ← add the extra fields from the payload

    if (!userId || !subject || !errorMessage) {
      return NextResponse.json(
        { message: 'Missing required fields: userId, subject, errorMessage' },
        { status: 400 },
      );
    }

    await connectToDatabase();

    const userDetails = await UserDetails.findOne({
      user_id: new mongoose.Types.ObjectId(userId),
    });

    if (!userDetails) {
      return NextResponse.json({ message: 'User not found' }, { status: 404 });
    }

    // ---- NEW: sync UserCases so the dashboard reflects reality ----
    if (processName === 'document_upload') {
      const isSuccess = status === 'success';
      const updateFields = {
        document_upload_task_status: isSuccess ? 'completed' : 'failed',
        document_upload_message: isSuccess ? '' : (errorMessage || 'Document verification failed.'),
        document_upload_error_type: isSuccess ? null : (error_type || 'technical_failure'),
        document_upload_error_code: isSuccess ? null : (error_code || null),
        document_upload_retryable: !!retryable,
        document_upload_retry_exhausted: !!retry_exhausted,
        document_upload_last_attempt_at: new Date(),
      };

      const filter = task_id
        ? { document_upload_task_id: task_id }
        : claim_id
          ? { claim_id }
          : { user_id: new mongoose.Types.ObjectId(userId) };

      // A claimant can have several cases, so the user_id fallback must land on
      // the most recent one rather than whichever Mongo returns first.
      const updated = await UserCases.findOneAndUpdate(
        filter,
        { $set: updateFields },
        { new: true, sort: { createdAt: -1 } },
      );
      console.log('[webhook] UserCases sync', { matched: !!updated, filter, updateFields });
    }
    // ---- end NEW ----

    // Normalize: accept either a single object or an array of properties
    const propertyList = Array.isArray(properties)
      ? properties
      : properties
        ? [properties]
        : [];


    // Brand palette (from catchmycash.com)
    const COLORS = {
      cream: '#f7f4ee',
      white: '#ffffff',
      red: '#c0392b',
      redDark: '#a5312a',
      redPaleBg: '#fbebe9',
      charcoal: '#2c2825',
      textBody: '#4a453f',
      textMuted: '#8a8378',
      border: '#e8e2d6',
    };

    // ---- Build one details card per property ----
    let detailsCards = '';
    propertyList.forEach((property, index) => {
      let rows = '';

      // Check for address in various possible field names
      const address = property?.address ||
        property?.Address ||
        property?.propertyAddress ||
        property?.formattedAddress ||
        property?.streetAddress ||
        '';

      if (address) {
        rows += `
          <tr>
            <td style="padding: 6px 0; color: ${COLORS.textMuted}; font-size: 14px; width: 140px; vertical-align:top; font-family: Arial, Helvetica, sans-serif;">Property Address</td>
            <td style="padding: 6px 0; color: ${COLORS.charcoal}; font-size: 14px; font-weight: 700; font-family: Arial, Helvetica, sans-serif;">${address}</td>
          </tr>`;
      }

      const claimId = property?.claimId || property?.claim_id || property?.ClaimId || '';
      if (claimId) {
        rows += `
          <tr>
            <td style="padding: 6px 0; color: ${COLORS.textMuted}; font-size: 14px; width: 140px; vertical-align:top; font-family: Arial, Helvetica, sans-serif;">Claim ID</td>
            <td style="padding: 6px 0; color: ${COLORS.charcoal}; font-size: 14px; font-weight: 700; font-family: Arial, Helvetica, sans-serif;">${claimId}</td>
          </tr>`;
      }

      const propertyId = property?.propertyId || property?.property_id || property?.PropertyId || '';
      if (propertyId) {
        rows += `
          <tr>
            <td style="padding: 6px 0; color: ${COLORS.textMuted}; font-size: 14px; width: 140px; vertical-align:top; font-family: Arial, Helvetica, sans-serif;">Property ID</td>
            <td style="padding: 6px 0; color: ${COLORS.charcoal}; font-size: 14px; font-weight: 700; font-family: Arial, Helvetica, sans-serif;">${propertyId}</td>
          </tr>`;
      }

      if (rows) {
        detailsCards += `
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${COLORS.cream}" style="background-color:${COLORS.cream}; border: 1px solid ${COLORS.border}; border-radius: 8px; margin-bottom: 14px;">
            <tr>
              <td style="padding: 16px 20px;">
                ${propertyList.length > 1
            ? `
                <p style="margin:0 0 10px; color:${COLORS.red}; font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; font-family: Arial, Helvetica, sans-serif;">
                  Property ${index + 1}
                </p>`
            : ''
          }
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  ${rows}
                </table>
              </td>
            </tr>
          </table>`;
      }
    });

    // If no details cards were generated, show a generic message
    if (!detailsCards) {
      detailsCards = `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${COLORS.cream}" style="background-color:${COLORS.cream}; border: 1px solid ${COLORS.border}; border-radius: 8px; margin-bottom: 14px;">
          <tr>
            <td style="padding: 16px 20px;">
              <p style="margin:0; color:${COLORS.textBody}; font-size:14px; font-family: Arial, Helvetica, sans-serif;">
                No property details available. Please check your submission and try again.
              </p>
            </td>
          </tr>
        </table>
      `;
    }

    // ---- Dynamic HTML email ----
    const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    </head>
    <body style="margin:0; padding:0; background-color:${COLORS.cream}; font-family: Arial, Helvetica, sans-serif;">
      <center style="width:100%; background-color:${COLORS.cream};">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" align="center" bgcolor="${COLORS.cream}" style="background-color:${COLORS.cream};">
          <tr>
            <td align="center" style="padding: 32px 16px;">
              <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center" bgcolor="${COLORS.white}" style="width:600px; max-width:600px; background-color:${COLORS.white}; border-radius: 12px; overflow:hidden;">
                <tr>
                  <td align="left" bgcolor="${COLORS.red}" style="background-color:${COLORS.red}; padding: 28px 32px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                      <tr>
                        <td>
                          <h1 style="margin: 14px 0 0; color:${COLORS.white}; font-size: 24px; font-weight: 700; font-family: Georgia, 'Times New Roman', serif;">
                            Claim Submission
                          </h1>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td bgcolor="${COLORS.white}" style="background-color:${COLORS.white}; padding: 32px;">
                    <p style="margin:0 0 16px; color:${COLORS.textBody}; font-size:15px; line-height:1.6; font-family: Arial, Helvetica, sans-serif;">
                      Dear ${userDetails.legal_name || 'User'},
                    </p>
                    <p style="margin:0 0 20px; color:${COLORS.textBody}; font-size:15px; line-height:1.6; font-family: Arial, Helvetica, sans-serif;">
                      We regret to inform you that there was an issue processing your recent property claim submission.
                    </p>
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${COLORS.redPaleBg}" style="background-color:${COLORS.redPaleBg}; border-radius: 6px; margin-bottom: 24px;">
                      <tr>
                        <td width="4" bgcolor="${COLORS.red}" style="background-color:${COLORS.red}; padding:0;"></td>
                        <td style="padding: 16px 20px;">
                          <p style="margin:0; color:${COLORS.redDark}; font-size:15px; font-weight:600; line-height:1.5; font-family: Arial, Helvetica, sans-serif;">
                            ${errorMessage || 'Something went wrong. Please try again.'}
                          </p>
                        </td>
                      </tr>
                    </table>
                    ${detailsCards}
                    <p style="margin:0; color:${COLORS.textBody}; font-size:15px; line-height:1.6; font-family: Arial, Helvetica, sans-serif;">
                      Please review the details above carefully and confirm they are correct. If anything looks incorrect or you have questions, please reach out to our support team before resubmitting.
                    </p>
                    <p style="margin:12px 0 0; color:${COLORS.textBody}; font-size:14px; line-height:1.6; font-family: Arial, Helvetica, sans-serif;">
                      Contact Support:
                      <a
                        href="mailto:help@catchmycash.com"
                        style="color:${COLORS.red}; font-weight:600; text-decoration:underline;"
                      >
                        help@catchmycash.com
                      </a>
                    </p>
                  </td>
                </tr>
                <tr>
                  <td bgcolor="${COLORS.cream}" style="background-color:${COLORS.cream}; padding: 24px 32px; border-top: 1px solid ${COLORS.border};">
                    <p style="margin:0; color:${COLORS.textMuted}; font-size:13px; line-height:1.5; font-family: Arial, Helvetica, sans-serif;">
                      Sincerely,<br/>
                      <strong style="color:${COLORS.charcoal};">The CatchMyCash Team</strong>
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </center>
    </body>
    </html>
    `;

    // ---- Plain text fallback ----
    let textContent = `
Dear ${userDetails.legal_name || 'User'},

We regret to inform you that there was an issue processing your recent property claim submission.

Error Details:
${errorMessage || 'Something went wrong. Please try again.'}
`;

    propertyList.forEach((property, index) => {
      const address = property?.address || property?.Address || property?.propertyAddress || '';
      const claimId = property?.claimId || property?.claim_id || property?.ClaimId || '';
      const propertyId = property?.propertyId || property?.property_id || property?.PropertyId || '';

      if (address || claimId || propertyId) {
        textContent +=
          propertyList.length > 1 ? `\nProperty ${index + 1}:` : '';
        if (address) textContent += `\nProperty Address: ${address}`;
        if (claimId) textContent += `\nClaim ID: ${claimId}`;
        if (propertyId) textContent += `\nProperty ID: ${propertyId}`;
        textContent += '\n';
      }
    });

    if (!textContent.includes('Property')) {
      textContent += '\nNo property details available.';
    }

    textContent += `
      Please review the details above carefully and confirm they are correct. If anything looks incorrect or you have questions, please reach out to our support team before resubmitting.

      Contact Support:
      Email: help@catchmycash.com

      Sincerely,
      The CatchMyCash Team
    `;

    await sendEmailTwilio({
      to: userDetails.email_id,
      subject: subject || 'Claim Submission Issue - Please Review',
      text: textContent,
      html: htmlContent,
    });

    return NextResponse.json(
      { message: 'Failure notification email sent successfully' },
      { status: 200 },
    );
  } catch (error) {
    console.error('Error sending failure notification email:', error);
    return NextResponse.json({ message: 'Server error' }, { status: 500 });
  }
}