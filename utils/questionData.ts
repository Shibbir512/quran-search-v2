export interface SelectableQuestion {
  id: string;
  text: string;
}

export const tajweedQuestions: SelectableQuestion[] = [
  { id: 't1', text: 'ইখফা কাকে বলে? ইখফার হরফ কয়টি ও কি কি?' },
  { id: 't2', text: 'ইদগাম কাকে বলে? ইদগামের হরফ কয়টি ও কি কি?' },
  { id: 't3', text: 'ইকলাব কাকে বলে? ইকলাবের হরফ কয়টি ও কি কি?' },
  { id: 't4', text: 'ইযহার কাকে বলে? ইযহারের হরফ কয়টি ও কি কি?' },
  { id: 't5', text: 'মদ্দে আসল কাকে বলে?' },
  { id: 't6', text: 'মদ্দে ফায়ী কাকে বলে? উহা কত প্রকার ও কি কি?' },
  { id: 't7', text: 'গুন্নাহ কাকে বলে? গুন্নাহর হরফ কয়টি ও কি কি?' },
  { id: 't8', text: 'ক্বলক্বলাহ কাকে বলে? ক্বলক্বলাহর হরফ কয়টি ও কি কি?' },
];

export interface DuaMasalaQuestion extends SelectableQuestion {
  type: 'দোয়া' | 'মাসআলা';
}


export const duaMasalaQuestions: DuaMasalaQuestion[] = [
  { id: 'dm1', type: 'দোয়া', text: 'বাথরুমে প্রবেশের দোয়া বল।' },
  { id: 'dm2', type: 'দোয়া', text: 'বাথরুম থেকে বের হওয়ার দোয়া বল।' },
  { id: 'dm3', type: 'দোয়া', text: 'মসজিদে প্রবেশের দোয়া বল।' },
  { id: 'dm4', type: 'দোয়া', text: 'মসজিদ থেকে বের হওয়ার দোয়া বল।' },
  { id: 'dm5', type: 'মাসআলা', text: 'নামাযের ওয়াজিব কয়টি ও কি কি?' },
  { id: 'dm6', type: 'মাসআলা', text: 'নামাযের ফরজ কয়টি ও কি কি?' },
  { id: 'dm7', type: 'মাসআলা', text: 'ওযুর ফরজ কয়টি ও কি কি?' },
  { id: 'dm8', type: 'মাসআলা', text: 'গোসলের ফরজ কয়টি ও কি কি?' },
];
