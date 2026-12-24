export type QuestionBankGroup = 'tajweed1' | 'tajweed2' | 'masala1' | 'masala2';

export interface SelectableQuestion {
  id: string;
  text: string;
  group?: QuestionBankGroup;
}

export interface DuaMasalaQuestion extends SelectableQuestion {
  type: 'দোয়া' | 'মাসআলা';
}

/**
 * তাজবীদ ১ — তাজবীদের ১ নং প্রশ্ন এখান থেকে নির্বাচিত হবে (মোট ২৩টি প্রশ্ন)
 */
export const tajweed1Questions: SelectableQuestion[] = [
  { id: 't1_1', group: 'tajweed1', text: 'নুন সাকিন ও তানবীন পড়ার নিয়ম কয়টি ও কী কী?' },
  { id: 't1_2', group: 'tajweed1', text: 'ইযহার কাকে বলে? উদাহরণসহ বল।' },
  { id: 't1_3', group: 'tajweed1', text: 'ইকলাব কাকে বলে? তার উদাহরণ কী?' },
  { id: 't1_4', group: 'tajweed1', text: 'ইদগাম কাকে বলে? তা কত প্রকার ও কী কী?' },
  { id: 't1_5', group: 'tajweed1', text: 'ইদগামে বাগুন্নাহ ও ইদগামে বেগুন্নাহ কাকে বলে উদাহরণসহ বুঝিয়ে বল।' },
  { id: 't1_6', group: 'tajweed1', text: 'ইখফা কাকে বলে ইখফার হরফ কয়টি ও কী কী?' },
  { id: 't1_7', group: 'tajweed1', text: 'ওয়াজিব গুন্নাহ কাকে বলে? উদাহরণসহ বল।' },
  { id: 't1_8', group: 'tajweed1', text: 'গুন্নাহ মোট কত প্রকার ও কী কী?' },
  { id: 't1_9', group: 'tajweed1', text: 'সাকতা কাকে বলে? সাকতা এবং ওয়াকফের মাঝে পার্থক্য কী?' },
  { id: 't1_10', group: 'tajweed1', text: 'কোরআন শরীফে মোট কয়টি সাকতা রয়েছে?' },
  { id: 't1_11', group: 'tajweed1', text: 'মীম সাকিনকে পড়ার নিয়ম কয়টি ও কী কী?' },
  { id: 't1_12', group: 'tajweed1', text: 'মীম সাকিনকে কখন ইখফা, ইযহার ও ইদগাম করে পড়া হয়?' },
  { id: 't1_13', group: 'tajweed1', text: 'আল্লাহ্‌ শব্দের লাম উচ্চারণ করার পদ্ধতি কয়টি ও কী কী? আল্লাহ্‌ শব্দের লাম কখন মোটা করে পড়তে হয়?' },
  { id: 't1_14', group: 'tajweed1', text: 'মদ কত প্রকার ও কী কী? মদ্দে বদল কাকে বলে?' },
  { id: 't1_15', group: 'tajweed1', text: 'মদ্দে মুত্তাছেল কাকে বলে? তা পড়ার নিয়ম কী? উদাহরণ দাও।' },
  { id: 't1_16', group: 'tajweed1', text: 'মদ্দে মুনফাসিল কাকে বলে? তা পড়ার নিয়ম কী? উদাহরণ দাও।' },
  { id: 't1_17', group: 'tajweed1', text: 'মদ্দে আরেজী কাকে বলে? পড়ার নিয়ম কী?' },
  { id: 't1_18', group: 'tajweed1', text: 'মদ্দে লীন ও বদল কাকে বলে? উদাহরণ দাও।' },
  { id: 't1_19', group: 'tajweed1', text: 'মদ্দে লাযেম কাকে বলে? এবং তা কত প্রকার ও কী কী?' },
  { id: 't1_20', group: 'tajweed1', text: 'রা হরফটি কোন কোন সময় মোটা করে পড়তে হয়? কয়েকটি উদাহরণ দাও।' },
  { id: 't1_21', group: 'tajweed1', text: 'রা হরফটিকে কয়টি স্থানে চিকন করে পড়তে হয়?' },
  { id: 't1_22', group: 'tajweed1', text: 'মাখরাজ কাকে বলে? মাখরাজ কয়টি?' },
  { id: 't1_49', group: 'tajweed1', text: 'আল্লাহ্‌ শব্দের লাম কখন চিকন করে পড়তে হয়?' },
];

/**
 * তাজবীদ ২ — তাজবীদের ২ নং প্রশ্ন এখান থেকে নির্বাচিত হবে (মোট ২৫টি প্রশ্ন)
 */
export const tajweed2Questions: SelectableQuestion[] = [
  { id: 't2_24', group: 'tajweed2', text: 'ع : এর মাখরাজ কী?' },
  { id: 't2_25', group: 'tajweed2', text: 'ح : এর মাখরাজ কী?' },
  { id: 't2_26', group: 'tajweed2', text: 'غ : এর মাখরাজ কী?' },
  { id: 't2_27', group: 'tajweed2', text: 'خ : এর মাখরাজ কী?' },
  { id: 't2_28', group: 'tajweed2', text: 'ق : এর মাখরাজ কী?' },
  { id: 't2_29', group: 'tajweed2', text: 'ك : এর মাখরাজ কী?' },
  { id: 't2_30', group: 'tajweed2', text: 'ج : এর মাখরাজ কী?' },
  { id: 't2_31', group: 'tajweed2', text: 'ش : এর মাখরাজ কী?' },
  { id: 't2_32', group: 'tajweed2', text: 'ي : এর মাখরাজ কী?' },
  { id: 't2_33', group: 'tajweed2', text: 'ض : এর মাখরাজ কী?' },
  { id: 't2_34', group: 'tajweed2', text: 'ل : এর মাখরাজ কী?' },
  { id: 't2_35', group: 'tajweed2', text: 'ن : এর মাখরাজ কী?' },
  { id: 't2_36', group: 'tajweed2', text: 'ر : এর মাখরাজ কী?' },
  { id: 't2_37', group: 'tajweed2', text: 'ت : এর মাখরাজ কী?' },
  { id: 't2_38', group: 'tajweed2', text: 'د : এর মাখরাজ কী?' },
  { id: 't2_39', group: 'tajweed2', text: 'ط : এর মাখরাজ কী?' },
  { id: 't2_40', group: 'tajweed2', text: 'ص : এর মাখরাজ কী?' },
  { id: 't2_41', group: 'tajweed2', text: 'س : এর মাখরাজ কী?' },
  { id: 't2_42', group: 'tajweed2', text: 'ز : এর মাখরাজ কী?' },
  { id: 't2_43', group: 'tajweed2', text: 'ث : এর মাখরাজ কী?' },
  { id: 't2_44', group: 'tajweed2', text: 'ذ : এর মাখরাজ কী?' },
  { id: 't2_45', group: 'tajweed2', text: 'ف : এর মাখরাজ কী?' },
  { id: 't2_46', group: 'tajweed2', text: 'ب : এর মাখরাজ কী?' },
  { id: 't2_47', group: 'tajweed2', text: 'م : এর মাখরাজ কী?' },
  { id: 't2_48', group: 'tajweed2', text: 'و : এর মাখরাজ কী?' },
];

/**
 * মাসায়েল ১ — মাসায়েলের ১ নং প্রশ্ন এখান থেকে নির্বাচিত হবে (মোট ১২টি প্রশ্ন)
 */
export const masala1Questions: DuaMasalaQuestion[] = [
  { id: 'm1_50', group: 'masala1', type: 'মাসআলা', text: 'ওযুর ফরয কয়টি? কী কী?' },
  { id: 'm1_51', group: 'masala1', type: 'মাসআলা', text: 'ওযুর সুন্নত কয়টি ও কী কী?' },
  { id: 'm1_52', group: 'masala1', type: 'মাসআলা', text: 'ওযু শেষ করে কোন দোয়া পড়বে?' },
  { id: 'm1_53', group: 'masala1', type: 'মাসআলা', text: 'ওযু নষ্ট হওয়ার ৩টি কারণ বল।' },
  { id: 'm1_54', group: 'masala1', type: 'মাসআলা', text: 'গোসলের ফরয কয়টি? ও কী কী?' },
  { id: 'm1_55', group: 'masala1', type: 'মাসআলা', text: 'গোসলের সুন্নত কয়টি? ও কী কী?' },
  { id: 'm1_56', group: 'masala1', type: 'মাসআলা', text: 'কতটুকু সীমার মধ্যে পানি না পেলে তায়াম্মুম করা যায়?' },
  { id: 'm1_57', group: 'masala1', type: 'মাসআলা', text: 'তায়াম্মুম করার নিয়ম কী?' },
  { id: 'm1_58', group: 'masala1', type: 'মাসআলা', text: 'নামাযের ভিতর ও বাইরে কয় ফরয? নামাজের বাইরের ফরযগুলো বল।' },
  { id: 'm1_59', group: 'masala1', type: 'মাসআলা', text: 'নামাজের ভিতরের ফরযগুলো বল।' },
  { id: 'm1_60', group: 'masala1', type: 'মাসআলা', text: 'নামাজের মুস্তাহাব সময়গুলো বল।' },
  { id: 'm1_61', group: 'masala1', type: 'মাসআলা', text: 'নামাজের নিষিদ্ধ সময়গুলো বল।' },
];

/**
 * মাসায়েল ২ — মাসায়েলের ২ নং প্রশ্ন এখান থেকে নির্বাচিত হবে (মোট ১২টি প্রশ্ন)
 */
export const masala2Questions: DuaMasalaQuestion[] = [
  { id: 'm2_62', group: 'masala2', type: 'মাসআলা', text: 'নামাজের ওয়াজিব কয়টি? প্রথম সাতটি ওয়াজিব বল।' },
  { id: 'm2_63', group: 'masala2', type: 'মাসআলা', text: 'নামাজের শেষ সাতটি ওয়াজিব বল।' },
  { id: 'm2_64', group: 'masala2', type: 'মাসআলা', text: 'সিজদায়ে সাহভ কাকে বলে? বুঝিয়ে বল।' },
  { id: 'm2_65', group: 'masala2', type: 'মাসআলা', text: 'যে সকল কারণে সিজদায়ে সাহভ ওয়াজিব হয় তা থেকে কয়েকটি বল।' },
  { id: 'm2_66', group: 'masala2', type: 'মাসআলা', text: 'নামাজের মধ্যে সুন্নতে মুআক্কাদা কয়টি? প্রথম ৬টি বল।' },
  { id: 'm2_67', group: 'masala2', type: 'মাসআলা', text: 'নামাজের মধ্যে সুন্নতে মুআক্কাদা কয়টি? শেষ ৬টি বল।' },
  { id: 'm2_68', group: 'masala2', type: 'মাসআলা', text: 'জামাতে নামাজ পড়ার হুকুম কী? জামাতের একটি ফযিলত বল।' },
  { id: 'm2_69', group: 'masala2', type: 'মাসআলা', text: 'নামাজ ফাসেদের কারণ থেকে ৫টি কারণ বল।' },
  { id: 'm2_70', group: 'masala2', type: 'মাসআলা', text: 'যে সকল কারণে নামাজ মাকরুহ হয় তা থেকে ৫টি বল।' },
  { id: 'm2_71', group: 'masala2', type: 'মাসআলা', text: 'আযানের জওয়াব কীভাবে দিতে হয়?' },
  { id: 'm2_72', group: 'masala2', type: 'মাসআলা', text: 'ইকামাতের জওয়াবের পদ্ধতি কী?' },
  { id: 'm2_73', group: 'masala2', type: 'মাসআলা', text: 'কোন কোন তারিখে কোরবানী করা যায়?' },
];

// সমন্বিত তালিকা — ম্যানুয়াল ফর্ম, প্রিন্ট অ্যাডাপ্টার ও কোয়েশ্চেন ব্যাংক ম্যানেজারের সামঞ্জস্যের জন্য
export const tajweedQuestions: SelectableQuestion[] = [
  ...tajweed1Questions,
  ...tajweed2Questions,
];

export const duaMasalaQuestions: DuaMasalaQuestion[] = [
  ...masala1Questions,
  ...masala2Questions,
];
