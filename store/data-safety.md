# Play Console – Data safety answers

**Does your app collect or share any of the required user data types?** Yes

**Is all of the user data collected by your app encrypted in transit?** Yes (HTTPS only; the release build blocks cleartext traffic)

**Do you provide a way for users to request that their data is deleted?** Yes. In the app under *Profile → Delete account*, and on the web at `https://taarak-api.salmongrass-d23275af.centralindia.azurecontainerapps.io/account-deletion`.

## Data types

For every type below, **Shared = No**. Google Play and Google Cloud act as service providers, which Play does not count as sharing.

| Category | Data type | Collected | Processed ephemerally? | Required / optional | Purposes |
|---|---|---|---|---|---|
| Personal info | Name | Yes | No | Required | App functionality, Account management |
| Personal info | Email address | Yes | No | Required | Account management |
| Personal info | User IDs | Yes | No | Required | App functionality, Account management, Fraud prevention |
| Personal info | Other info (date, time and place of birth; optional gender) | Yes | No | Required | App functionality |
| Financial info | Purchase history | Yes | No | Optional | App functionality, Fraud prevention |
| Messages | Other in-app messages | Yes | No | Optional | App functionality |
| App activity | Other user-generated content (astrologer profiles, abuse reports) | Yes | No | Optional | App functionality, Fraud prevention / security |

## Not collected

- Location: approximate and precise. The birthplace is chosen from a list and is not read from the device.
- Phone number, physical address
- Contacts, calendar, photos, videos, audio, files (the app only writes its own PDFs)
- Health and fitness, web browsing
- App info and performance: no crash or analytics SDKs
- Device or other IDs: no advertising ID

## Security practices to declare

- Data is encrypted in transit: Yes
- Users can request deletion: Yes
- Committed to the Play Families policy: No (the app is not for children)
- Independent security review: No (leave unchecked unless you get one)
