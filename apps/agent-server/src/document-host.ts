/** Document operations are scoped to one host window and one active turn.
 * Each adapter owns range validation, undo groups and native formula support.
 * Never retry a write after a transport failure with unknown execution status.
 */
export type DocumentWrite = 'undo' | 'deliver' | 'convertTextEquations' | 'compose'
  | 'format' | 'edit' | 'patch' | 'comment';
export type DocumentOperation = DocumentWrite | 'subranges' | 'subrange' | 'selectionPage' | 'split'
  | 'fingerprint' | 'structure' | 'dois' | 'citations' | 'inspectUndo' | 'extract' | 'validateTemplate'
  | 'objects' | 'textEquations' | 'auditSelection' | 'audit' | 'headingGaps' | 'mentions'
  | 'blocks' | 'outline' | 'section' | 'read' | 'find' | 'review' | 'locate';
export type DocumentHost = (op:DocumentOperation,args:object)=>Promise<any>;
